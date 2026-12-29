/**
 * Connecting a cloud: its key, and EvoCloud's modules for it.
 *
 * The key goes into the Secret the modules' guide names, where the program that
 * makes things reads it. This page writes that Secret and never reads it back:
 * whether it is there is asked for without its contents.
 */
import { patch, post, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { Provider } from '../clouds/types';
import { readiness } from './conditions';
import { CLOUD_LABEL, Modules } from './orders';

const CHECKED = 'evocloud.dev/checked';
const ACCOUNT = 'evocloud.dev/account';
const SETTINGS = 'evocloud.dev/settings';

/** Where Flux and tofu-controller are set up to work, unless the modules are elsewhere. */
const HOME = 'flux-system';

const REPOSITORY = 'evocloud-tf-modules';
export const REPOSITORY_URL = `https://github.com/evocloud-dev/${REPOSITORY}`;

/* ------------------------------------------------------------- the modules */

/** EvoCloud's modules for a cloud, and what is wrong with them if they cannot be used. */
export type Source = Modules & { problem: string | null };

/**
 * A cloud's modules are a package of their own, or a folder of the repository.
 * Either will do; one that works goes before one that does not.
 */
export function sourceOf(
  provider: Provider,
  ociRepositories: any[],
  gitRepositories: any[]
): Source | null {
  const packageName = `${REPOSITORY}-${provider.folder.replace(/-provider-modules$/, '')}`;
  const isPackage = (r: any) =>
    r.metadata.name === packageName || String(r.spec?.url ?? '').endsWith(`/${packageName}`);
  const isRepository = (r: any) =>
    String(r.spec?.url ?? '')
      .replace(/\.git$/, '')
      .endsWith(`/evocloud-dev/${REPOSITORY}`);

  const read = (kind: Modules['kind'], path: string) => (r: any) => {
    const { state, message } = readiness(r);
    return {
      kind,
      name: r.metadata.name,
      namespace: r.metadata.namespace,
      path,
      problem: state === 'failed' ? message ?? 'unknown reason' : null,
    };
  };
  const found = [
    ...ociRepositories.filter(isPackage).map(read('OCIRepository', '')),
    ...gitRepositories.filter(isRepository).map(read('GitRepository', `${provider.folder}/`)),
  ];
  return found.find(source => !source.problem) ?? found[0] ?? null;
}

/** Where a cloud's key and orders go. */
export const homeOf = (source: Source | null, others: (Source | null)[]) =>
  (source ?? others.find(Boolean))?.namespace ?? HOME;

/** Fetch the modules of every cloud, from GitHub, where everybody may read them. */
export async function addModules(namespace: string): Promise<void> {
  try {
    await post(`/apis/source.toolkit.fluxcd.io/v1/namespaces/${namespace}/gitrepositories`, {
      apiVersion: 'source.toolkit.fluxcd.io/v1',
      kind: 'GitRepository',
      metadata: { name: REPOSITORY, namespace },
      spec: { url: REPOSITORY_URL, ref: { branch: 'main' }, interval: '1h' },
    });
  } catch (err: any) {
    // Another cloud was connected in the meantime.
    if (err?.status !== 409) {
      throw err;
    }
  }
}

/* ----------------------------------------------------------------- the key */

export interface Connection {
  /** `unknown` for somebody who may not look. */
  state: 'connected' | 'missing' | 'unknown';
  /** Whose key it is, where the provider said. */
  account: string | null;
  /** When the provider last said the key works. Null when it was never asked. */
  checked: string | null;
  /** What was picked from a list, such as the region. Not secret, so shown. */
  settings: Record<string, string>;
  /** The namespace it would go in is not there either. */
  homeless: boolean;
}

const NOTHING = { account: null, checked: null, settings: {}, homeless: false };

function readSettings(text: string | undefined): Record<string, string> {
  try {
    return JSON.parse(text ?? '{}') ?? {};
  } catch {
    return {};
  }
}

const secretPath = (namespace: string, name = '') =>
  `/api/v1/namespaces/${namespace}/secrets${name && `/${name}`}`;

export async function connectionOf(provider: Provider, namespace: string): Promise<Connection> {
  try {
    const secret = await request(secretPath(namespace, provider.key.secret), {
      // Everything but the key itself.
      headers: { Accept: 'application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1' },
    });
    const annotations = secret?.metadata?.annotations ?? {};
    return {
      state: 'connected',
      account: annotations[ACCOUNT] ?? null,
      checked: annotations[CHECKED] ?? null,
      settings: readSettings(annotations[SETTINGS]),
      homeless: false,
    };
  } catch (err: any) {
    if (err?.status !== 404) {
      return { ...NOTHING, state: 'unknown' };
    }
    const homeless = await request(`/api/v1/namespaces/${namespace}`).then(
      () => false,
      (e: any) => e?.status === 404
    );
    return { ...NOTHING, state: 'missing', homeless };
  }
}

/** Save a key, in place of the one before. */
export async function saveKey(
  provider: Provider,
  namespace: string,
  values: Record<string, string>,
  /** Null when the provider could not be asked. */
  check: { account: string | null } | null
): Promise<void> {
  const { secret: name, fields, derive } = provider.key;
  const filled = Object.fromEntries(fields.map(({ key }) => [key, (values[key] ?? '').trim()]));
  const content = {
    metadata: {
      labels: { [CLOUD_LABEL]: provider.id },
      annotations: {
        // Null takes away what was said of the key before.
        [ACCOUNT]: check?.account ?? null,
        [CHECKED]: check ? new Date().toISOString() : null,
        [SETTINGS]: JSON.stringify(
          Object.fromEntries(fields.filter(f => f.choices).map(f => [f.key, filled[f.key]]))
        ),
      },
    },
    stringData: { ...filled, ...derive?.(filled) },
  };
  try {
    await patch(secretPath(namespace, name), content);
  } catch (err: any) {
    if (err?.status !== 404) {
      throw err;
    }
    const annotations = Object.fromEntries(
      Object.entries(content.metadata.annotations).filter(([, value]) => value !== null)
    );
    await post(secretPath(namespace), {
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'Opaque',
      metadata: { name, namespace, labels: content.metadata.labels, annotations },
      stringData: content.stringData,
    });
  }
}

/** Forget a key. Not while orders need it: without it nothing they made can be deleted. */
export const forgetKey = (provider: Provider, namespace: string): Promise<unknown> =>
  remove(secretPath(namespace, provider.key.secret));
