/**
 * The two programs an order needs on the cluster: Flux fetches EvoCloud's
 * modules, tofu-controller runs them at the cloud.
 *
 * A program leaves its kinds behind when it is removed, and some clusters have
 * the kinds only, so both the kind and the running program are looked for.
 */
import { patch, post, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import packed from '../data/cloudPrograms.json';
import { readiness } from './conditions';

export interface Program {
  id: 'flux' | 'tofu';
  name: string;
  /** What it is for, after its name. */
  does: string;
  /** The version the button installs, and the command too. */
  version: string;
  command: string;
  docs: string;
  /** Where its own kind is listed. */
  kind: string;
  /** The image of the part an order needs. The name before it differs per registry. */
  image: RegExp;
}

const packedAs = (id: Program['id']) => ({
  id,
  version: packed[id].version,
  command: `kubectl apply -f ${packed[id].url}`,
});

// In the order to install them: Flux is what installs tofu-controller.
export const PROGRAMS: Program[] = [
  {
    ...packedAs('flux'),
    name: 'Flux',
    does: 'fetches EvoCloud’s instructions for each cloud from GitHub.',
    docs: 'https://fluxcd.io/flux/installation/',
    kind: '/apis/source.toolkit.fluxcd.io/v1/gitrepositories',
    image: /(^|\/)source-controller([:@]|$)/,
  },
  {
    ...packedAs('tofu'),
    name: 'tofu-controller',
    does: 'follows those instructions and creates what was ordered.',
    docs: 'https://flux-iac.github.io/tofu-controller/getting_started/',
    kind: '/apis/infra.contrib.fluxcd.io/v1alpha2/terraforms',
    image: /(^|\/)(tofu|tf)-controller([:@]|$)/,
  },
];

/** `unknown` when the user may not look: never a reason to say it is missing. */
export type ProgramState = 'missing' | 'starting' | 'running' | 'unknown';

/** Every Deployment, or null when the user may not look. */
export const deploymentsOf = (): Promise<any[] | null> =>
  request('/apis/apps/v1/deployments').then(
    list => list?.items ?? [],
    () => null
  );

/** Whether the cluster knows a kind, asked where it is listed. */
export const hasKind = (path: string): Promise<boolean> =>
  request(`${path}?limit=1`).then(
    () => true,
    err => err?.status !== 404
  );

/** How a program is doing, and the Deployment that runs it. */
export function programIn(
  deployments: any[] | null,
  image: RegExp,
  isKnown: boolean
): { state: ProgramState; deployment?: any } {
  if (!isKnown) {
    return { state: 'missing' };
  }
  if (!deployments) {
    return { state: 'unknown' };
  }
  const found = deployments.filter(d =>
    d.spec?.template?.spec?.containers?.some((c: any) => image.test(c.image ?? ''))
  );
  const running = found.find(d => d.status?.availableReplicas > 0);
  return {
    state: running ? 'running' : found.length ? 'starting' : 'missing',
    deployment: running ?? found[0],
  };
}

export interface CloudSetup {
  states: Record<Program['id'], ProgramState>;
  /** Kinds the cluster does not know, so nothing can be saved there. */
  kindless: Program['id'][];
  /** Such as "1.33", when Flux needs a newer Kubernetes than that. */
  tooOld: string | null;
}

/** The oldest Kubernetes the packed Flux runs on. */
export const OLDEST_KUBERNETES = 35;

export async function cloudSetup(): Promise<CloudSetup> {
  const [deployments, version, ...kinds] = await Promise.all([
    deploymentsOf(),
    request('/version').catch(() => null),
    ...PROGRAMS.map(({ kind }) => hasKind(kind)),
  ]);

  const [, major, minor] = /^v?(\d+)\.(\d+)/.exec(version?.gitVersion ?? '') ?? [];
  return {
    states: Object.fromEntries(
      PROGRAMS.map(({ id, image }, i) => [id, programIn(deployments, image, kinds[i]).state])
    ) as CloudSetup['states'],
    kindless: PROGRAMS.filter((_, i) => !kinds[i]).map(program => program.id),
    tooOld: major === '1' && Number(minor) < OLDEST_KUBERNETES ? `${major}.${minor}` : null,
  };
}

/** Whether the signed-in user is an admin of the whole cluster, as installing needs. */
export async function mayInstall(): Promise<boolean> {
  const review = await post('/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', {
    apiVersion: 'authorization.k8s.io/v1',
    kind: 'SelfSubjectAccessReview',
    spec: { resourceAttributes: { group: '*', resource: '*', verb: '*' } },
  });
  return !!review?.status?.allowed;
}

/**
 * Do what the program's command does. Safe to do again after it stopped halfway.
 * What somebody else set differently is left alone: the cluster refuses with a 409.
 */
export async function install(id: Program['id'], onProgress: (done: number, of: number) => void) {
  const { objects } = packed[id] as { objects: { path: string; object: object }[] };
  for (const [i, { path, object }] of objects.entries()) {
    onProgress(i, objects.length);
    await apply(path, object);
  }
}

/** Server-side apply, as `kubectl apply --server-side` does. */
export const apply = (path: string, object: object): Promise<unknown> =>
  patch(`${path}?fieldManager=evocloud`, object, false, {
    headers: { Accept: 'application/json', 'Content-Type': 'application/apply-patch+yaml' },
  });

/** What Flux says went wrong while installing tofu-controller, if anything. */
export async function installProblem(): Promise<string | null> {
  try {
    const { state, message } = readiness(await request(packed.tofu.objects[1].path));
    return state === 'failed' ? message ?? null : null;
  } catch {
    return null;
  }
}

/** Something has to be installed, or to finish starting, before an order can work. */
export const isIncomplete = ({ states }: CloudSetup) =>
  Object.values(states).some(state => state === 'missing' || state === 'starting');
