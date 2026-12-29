/**
 * The program behind each service: whether it runs, which namespaces it looks
 * after, and installing it.
 *
 * It is installed the way EvoCloud does it, with Flux and the same chart, but so
 * that it looks after every namespace.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { SERVICES } from '../services';
import { Chart, Installed, Service } from '../services/types';
import { apply, deploymentsOf, hasKind, programIn, ProgramState } from './cloudSetup';
import { readiness } from './conditions';
import { mainPath } from './serviceOrders';

/** Something that needs a program to be ordered. */
export type Programmed = Pick<Service, 'id' | 'name' | 'program'>;

/** With where its own kind is listed, to tell whether the cluster knows it. */
export interface Checked extends Programmed {
  path: string;
}

export const SERVICE_NEEDS: Checked[] = SERVICES.map(service => ({
  ...service,
  path: mainPath(service),
}));

export interface FoundProgram {
  state: ProgramState;
  /** Whether it looks after a namespace. Yes to all where that is not known. */
  serves: (namespace: string) => boolean;
  /** Where it runs. */
  namespace?: string;
  /** What runs it. Undefined where the user may not look. */
  deployment?: any;
}

export interface FoundPrograms {
  /** By the id of what needs it. */
  programs: Record<string, FoundProgram>;
  /** Flux, which is what installs the others. */
  flux: ProgramState;
  /** Whether cert-manager is there, which some of them need. */
  hasCertManager: boolean;
}

const HELM_RELEASES = '/apis/helm.toolkit.fluxcd.io/v2/helmreleases';
export const CERTIFICATES = '/apis/cert-manager.io/v1/certificates';
const HELM_CONTROLLER = /(^|\/)helm-controller([:@]|$)/;

export async function findPrograms(needs: Checked[] = SERVICE_NEEDS): Promise<FoundPrograms> {
  const [deployments, hasFlux, hasCertManager, ...kinds] = await Promise.all([
    deploymentsOf(),
    hasKind(HELM_RELEASES),
    hasKind(CERTIFICATES),
    ...needs.map(({ path }) => hasKind(path)),
  ]);
  const programs = await Promise.all(
    needs.map(async ({ id, program }, i): Promise<[string, FoundProgram]> => {
      const { state, deployment } = programIn(deployments, program.image, kinds[i]);
      return [
        id,
        {
          state,
          namespace: deployment?.metadata.namespace,
          deployment,
          serves: deployment
            ? program.serves(await installedAs(deployment, program.image))
            : () => true,
        },
      ];
    })
  );
  return {
    programs: Object.fromEntries(programs),
    flux: programIn(deployments, HELM_CONTROLLER, hasFlux).state,
    hasCertManager,
  };
}

/** What a Deployment is set to, and the ConfigMaps it reads its settings from. */
export async function installedAs(deployment: any, image: RegExp): Promise<Installed> {
  const own: string = deployment.metadata.namespace;
  const { containers, volumes = [] } = deployment.spec.template.spec;
  const container = containers.find((c: any) => image.test(c.image ?? ''));
  const names = [
    ...volumes.map((v: any) => v.configMap?.name),
    ...(container.envFrom ?? []).map((e: any) => e.configMapRef?.name),
    ...[...(container.command ?? []), ...(container.args ?? [])].map(
      (arg: string) => /^--config-map-name=(.+)$/.exec(arg)?.[1]
    ),
  ].filter(Boolean);
  const configs = await Promise.all(
    [...new Set<string>(names)].map(name =>
      request(`/api/v1/namespaces/${own}/configmaps/${name}`).then(
        found => found?.data ?? {},
        () => ({})
      )
    )
  );
  return {
    own,
    configs,
    arg: name =>
      (container.args ?? [])
        .find((arg: string) => arg.startsWith(`--${name}=`))
        ?.slice(name.length + 3),
    env: name => {
      const found = container.env?.find((e: any) => e.name === name);
      return found?.valueFrom?.fieldRef?.fieldPath === 'metadata.namespace'
        ? own
        : found && (found.value ?? '');
    },
  };
}

/* ------------------------------------------------------------- installing */

const FLUX = 'flux-system';

/** As EvoCloud installs it, kubeapp-essentials in evocloud-paas. */
export const CERT_MANAGER: Chart = {
  name: 'cert-manager',
  namespace: 'cert-manager',
  url: 'oci://quay.io/jetstack/charts/cert-manager',
  version: '1.21.*',
  values: { crds: { enabled: true } },
};

/** What to install for a service here, in this order. */
export function chartsFor({ program }: Programmed, found: FoundPrograms | null): Chart[] {
  const { chart, brings, needsCertManager, first = [] } = program;
  const there = brings && found?.programs[brings.service]?.namespace;
  return [
    ...(needsCertManager && !found?.hasCertManager ? [CERT_MANAGER] : []),
    ...first,
    there ? { ...chart, values: { ...chart.values, ...brings.unlessIn(there) } } : chart,
  ];
}

export const installOf = (
  service: Programmed,
  found: FoundPrograms | null
): { path: string; object: object }[] =>
  chartsFor(service, found).flatMap((chart, i, all) => releaseOf(chart, all.slice(0, i)));

const isPackage = ({ url }: Chart) => url.startsWith('oci://');

/** Where Flux gets a chart from. */
const sourceOf = (chart: Chart) =>
  `/apis/source.toolkit.fluxcd.io/v1/namespaces/${FLUX}/` +
  `${isPackage(chart) ? 'ocirepositories' : 'helmrepositories'}/${chart.name}`;

function releaseOf(what: Chart, after: Chart[]) {
  const { name, namespace, url, version, values } = what;
  const source = {
    kind: isPackage(what) ? 'OCIRepository' : 'HelmRepository',
    name,
    namespace: FLUX,
  };
  return [
    {
      path: `/api/v1/namespaces/${namespace}`,
      object: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } },
    },
    {
      path: sourceOf(what),
      object: {
        apiVersion: 'source.toolkit.fluxcd.io/v1',
        kind: source.kind,
        metadata: { name, namespace: FLUX },
        spec: {
          interval: '12h',
          url,
          ...(isPackage(what) && {
            layerSelector: {
              mediaType: 'application/vnd.cncf.helm.chart.content.v1.tar+gzip',
              operation: 'copy',
            },
            ref: { semver: version },
          }),
        },
      },
    },
    {
      path: releasePath({ name, namespace }),
      object: {
        apiVersion: 'helm.toolkit.fluxcd.io/v2',
        kind: 'HelmRelease',
        metadata: { name, namespace },
        spec: {
          ...(isPackage(what)
            ? { chartRef: source }
            : { chart: { spec: { chart: what.chart ?? name, version, sourceRef: source } } }),
          interval: '30m',
          timeout: '15m',
          install: { remediation: { retries: 3 } },
          upgrade: { remediation: { retries: 2 } },
          ...(after.length && {
            dependsOn: after.map(first => ({ name: first.name, namespace: first.namespace })),
          }),
          values,
        },
      },
    },
  ];
}

const releasePath = ({ name, namespace }: Pick<Chart, 'name' | 'namespace'>) =>
  `/apis/helm.toolkit.fluxcd.io/v2/namespaces/${namespace}/helmreleases/${name}`;

/** Safe to do again after it stopped halfway. */
export async function installProgram(service: Programmed, found: FoundPrograms | null) {
  for (const { path, object } of installOf(service, found)) {
    await apply(path, object);
  }
}

/** What Flux says went wrong while installing it, if anything. */
export async function programProblem({ program }: Programmed): Promise<string | null> {
  const charts = [
    ...(program.needsCertManager ? [CERT_MANAGER] : []),
    ...(program.first ?? []),
    program.chart,
  ];
  for (const path of charts.flatMap(chart => [sourceOf(chart), releasePath(chart)])) {
    try {
      const { state, message } = readiness(await request(path));
      if (state === 'failed') {
        return message ?? null;
      }
    } catch {
      // Not there, or not ours to read: nothing to say about it.
    }
  }
  return null;
}
