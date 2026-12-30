/**
 * Connecting a cloud: the keys of its accounts, and EvoCloud's modules for it.
 *
 * Each key goes into a Secret of its own, where the program that makes things
 * reads it. This page writes those Secrets and never reads them back: which are
 * there is asked for without their contents.
 */
import { patch, post, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { accountIn, secretOf } from '../clouds/form';
import { Provider } from '../clouds/types';
import { readiness } from './conditions';
import { CLOUD_LABEL, Modules } from './orders';

const CHECKED = 'evocloud.dev/checked';
const ACCOUNT = 'evocloud.dev/account';
const NAME = 'evocloud.dev/account-name';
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

/* ---------------------------------------------------------------- the keys */

export interface Account {
  /** '' for the first. Part of the names of its Secret and its orders, so it never changes. */
  id: string;
  /** What to call it on screen. */
  label: string;
  /** Somebody gave it that name, and it was not made up here. */
  named: boolean;
  /**
   * `missing` for one that has orders and no key any more, `unknown` for
   * somebody who may not look.
   */
  state: 'connected' | 'missing' | 'unknown';
  /** Whose key it is, where the provider said. */
  account: string | null;
  /** When the provider last said the key works. Null when it was never asked. */
  checked: string | null;
  /** What was picked from a list, such as the region. Not secret, so shown. */
  settings: Record<string, string>;
}

export interface Accounts {
  accounts: Account[];
  /** False for somebody who may not list them, so there can be more than these. */
  complete: boolean;
  /** The namespace they would go in is not there. */
  homeless: boolean;
}

function readSettings(text: string | undefined): Record<string, string> {
  try {
    return JSON.parse(text ?? '{}') ?? {};
  } catch {
    return {};
  }
}

const secretPath = (namespace: string, name = '') =>
  `/api/v1/namespaces/${namespace}/secrets${name && `/${name}`}`;

/** Asks for everything but the keys themselves. */
const withoutContents = (kind: string) => ({
  headers: { Accept: `application/json;as=${kind};g=meta.k8s.io;v=v1` },
});

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function accountFrom(id: string, state: Account['state'], secret?: any): Account {
  const annotations = secret?.metadata?.annotations ?? {};
  const account = annotations[ACCOUNT] ?? null;
  return {
    id,
    label: annotations[NAME] || capital(id || account || 'first account'),
    named: !!annotations[NAME],
    state,
    account,
    checked: annotations[CHECKED] ?? null,
    settings: readSettings(annotations[SETTINGS]),
  };
}

const oneAccount = (provider: Provider, namespace: string, id: string): Promise<Account> =>
  request(
    secretPath(namespace, secretOf(provider, id)),
    withoutContents('PartialObjectMetadata')
  ).then(
    secret => accountFrom(id, 'connected', secret),
    err => accountFrom(id, err?.status === 404 ? 'missing' : 'unknown')
  );

/** The accounts of a cloud, the first one first and then by name. */
export async function accountsOf(
  provider: Provider,
  namespace: string,
  /** Those there have to be, because orders are on them. */
  used: string[]
): Promise<Accounts> {
  const listed: Account[] | null = await request(
    `${secretPath(namespace)}?labelSelector=${encodeURIComponent(`${CLOUD_LABEL}=${provider.id}`)}`,
    withoutContents('PartialObjectMetadataList')
  ).then(
    list =>
      (list?.items ?? []).flatMap((secret: any) => {
        const id = accountIn(provider, secret.metadata.name);
        return id === null ? [] : [accountFrom(id, 'connected', secret)];
      }),
    () => null
  );
  // The first is asked for by name as well: an admin may have made it by hand,
  // without the label. So are those with orders, for who may not list them.
  const others = [...new Set(['', ...used])].filter(id => !listed?.some(a => a.id === id));
  const asked = await Promise.all(others.map(id => oneAccount(provider, namespace, id)));
  const accounts = [
    ...(listed ?? []),
    ...asked.filter(
      a =>
        a.state === 'connected' ||
        used.includes(a.id) ||
        // One that may be there, unless there are others to work with.
        (a.state === 'unknown' && !listed?.length)
    ),
  ].sort((a, b) => Number(!!a.id) - Number(!!b.id) || a.label.localeCompare(b.label));

  const homeless =
    accounts.length === 0 &&
    (await request(`/api/v1/namespaces/${namespace}`).then(
      () => false,
      (e: any) => e?.status === 404
    ));
  return { accounts, complete: !!listed, homeless };
}

/** What is wrong with the name of an account. */
export function nameProblem(name: string, others: Account[]): string | null {
  const plain = name.trim();
  if (plain.length > 30) {
    return 'Use 30 characters at most.';
  }
  return others.some(a => a.label.toLowerCase() === plain.toLowerCase())
    ? 'You have an account with this name already.'
    : null;
}

/** The account that is already there for this key. One in another region is another. */
export const twinOf = (
  others: Account[],
  account: string | null,
  settings: Record<string, string>
): Account | undefined =>
  others.find(
    other =>
      !!account &&
      other.account === account &&
      Object.keys(settings).every(key => settings[key] === other.settings[key])
  );

/** What was picked from a list for a key. */
export const settingsOf = (
  { key: { fields } }: Provider,
  values: Record<string, string>
): Record<string, string> =>
  Object.fromEntries(fields.filter(f => f.choices).map(f => [f.key, (values[f.key] ?? '').trim()]));

/** Save a key, in place of the one before unless it is for a new account. */
export async function saveKey(
  provider: Provider,
  namespace: string,
  values: Record<string, string>,
  /** Null when the provider could not be asked. */
  check: { account: string | null } | null,
  {
    id = '',
    name,
    isNew = false,
  }: {
    id?: string;
    /** Left out to keep the name it has. */
    name?: string;
    /** Never write over a key that turns out to be there. */
    isNew?: boolean;
  } = {}
): Promise<void> {
  const { fields, derive } = provider.key;
  const filled = Object.fromEntries(fields.map(({ key }) => [key, (values[key] ?? '').trim()]));
  const secret = secretOf(provider, id);
  const content = {
    metadata: {
      labels: { [CLOUD_LABEL]: provider.id },
      annotations: {
        // Null takes away what was said of the key before.
        [ACCOUNT]: check?.account ?? null,
        [CHECKED]: check ? new Date().toISOString() : null,
        [SETTINGS]: JSON.stringify(settingsOf(provider, values)),
        ...(name?.trim() && { [NAME]: name.trim() }),
      },
    },
    stringData: { ...filled, ...derive?.(filled) },
  };
  const create = () =>
    post(secretPath(namespace), {
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'Opaque',
      metadata: {
        name: secret,
        namespace,
        labels: content.metadata.labels,
        annotations: Object.fromEntries(
          Object.entries(content.metadata.annotations).filter(([, value]) => value !== null)
        ),
      },
      stringData: content.stringData,
    });

  if (isNew) {
    await create();
    return;
  }
  try {
    await patch(secretPath(namespace, secret), content);
  } catch (err: any) {
    if (err?.status !== 404) {
      throw err;
    }
    await create();
  }
}

/** Call an account something else. Its orders keep working: they go by its id. */
export const renameAccount = (
  provider: Provider,
  namespace: string,
  id: string,
  name: string
): Promise<unknown> =>
  patch(secretPath(namespace, secretOf(provider, id)), {
    metadata: {
      // One made by hand has no label, and would not be listed.
      labels: { [CLOUD_LABEL]: provider.id },
      annotations: { [NAME]: name.trim() },
    },
  });

/** Forget a key. Not while orders need it: without it nothing they made can be deleted. */
export const forgetKey = (provider: Provider, namespace: string, id = ''): Promise<unknown> =>
  remove(secretPath(namespace, secretOf(provider, id)));
