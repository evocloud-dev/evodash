import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVIDERS } from '../clouds';
import {
  Account,
  accountsOf,
  addModules,
  forgetKey,
  homeOf,
  nameProblem,
  renameAccount,
  saveKey,
  sourceOf,
  twinOf,
} from './cloudKeys';

const api = vi.hoisted(() => ({
  request: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => api);
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

beforeEach(() => {
  Object.values(api).forEach(fn => fn.mockReset());
});

const [hetzner, aws, google] = PROVIDERS;
const SECRETS = '/api/v1/namespaces/flux-system/secrets';

const source = (name: string, url: string, ready = 'True', namespace = 'flux-system') => ({
  metadata: { name, namespace },
  spec: { url },
  status: { conditions: [{ type: 'Ready', status: ready, message: 'denied', reason: 'x' }] },
});

describe('the modules of a cloud', () => {
  const git = source('modules', 'https://github.com/evocloud-dev/evocloud-tf-modules.git');
  const oci = source('m', 'oci://ghcr.io/evocloud-dev/oci/evocloud-tf-modules-hcloud');

  it('are a package of their own, or a folder of the repository', () => {
    expect(sourceOf(hetzner, [oci], [])).toMatchObject({ kind: 'OCIRepository', path: '' });
    expect(sourceOf(aws, [oci], [])).toBeNull();
    expect(sourceOf(aws, [oci], [git])).toMatchObject({
      kind: 'GitRepository',
      path: 'aws-provider-modules/',
    });
  });

  it('are taken from one that works, and otherwise say what is wrong', () => {
    const broken = { ...oci, status: source('', '', 'False').status };
    expect(sourceOf(hetzner, [broken], [git])!.kind).toBe('GitRepository');
    expect(sourceOf(hetzner, [broken], [])!.problem).toBe('denied');
  });

  it('are not something else with a similar name', () => {
    const fork = source('x', 'https://github.com/other/evocloud-tf-modules');
    expect(sourceOf(aws, [], [fork])).toBeNull();
  });

  it('decide where a cloud’s key goes', () => {
    const elsewhere = sourceOf(
      hetzner,
      [{ ...oci, metadata: { name: 'm', namespace: 'infra' } }],
      []
    );
    expect(homeOf(elsewhere, [])).toBe('infra');
    expect(homeOf(null, [null, elsewhere])).toBe('infra');
    expect(homeOf(null, [null])).toBe('flux-system');
  });

  it('may have been added by somebody else just now', async () => {
    api.post.mockRejectedValueOnce({ status: 409 });
    await expect(addModules('flux-system')).resolves.toBeUndefined();
    api.post.mockRejectedValueOnce({ status: 403 });
    await expect(addModules('flux-system')).rejects.toEqual({ status: 403 });
  });
});

/** A Secret as the cluster describes it, without what is in it. */
const described = (name: string, annotations: Record<string, string> = {}) => ({
  metadata: { name, annotations },
});

/** A cluster with these Secrets. A number is the error it answers with instead. */
function cluster(listed: object[] | number, byName: Record<string, object | number> = {}) {
  api.request.mockImplementation(async (path: string) => {
    const answer = path.includes('labelSelector')
      ? typeof listed === 'number'
        ? listed
        : { items: listed }
      : byName[path.split('/').pop()!] ?? 404;
    if (typeof answer === 'number') {
      throw { status: answer };
    }
    return answer;
  });
}

describe('the accounts of a cloud', () => {
  const work = described('aws-credentials-work', {
    'evocloud.dev/account-name': 'Work',
    'evocloud.dev/account': 'account 2',
    'evocloud.dev/settings': '{"AWS_REGION":"eu-west-1"}',
  });
  const first = described('aws-credentials', { 'evocloud.dev/account': 'account 1' });

  it('are looked for without reading a key', async () => {
    cluster([work, first]);
    const { accounts, complete } = await accountsOf(aws, 'flux-system', []);
    expect(complete).toBe(true);
    expect(accounts).toEqual([
      {
        id: '',
        label: 'Account 1',
        named: false,
        state: 'connected',
        account: 'account 1',
        checked: null,
        settings: {},
      },
      {
        id: 'work',
        label: 'Work',
        named: true,
        state: 'connected',
        account: 'account 2',
        checked: null,
        settings: { AWS_REGION: 'eu-west-1' },
      },
    ]);
    api.request.mock.calls.forEach(([, { headers }]) =>
      expect(headers.Accept).toContain('as=PartialObjectMetadata')
    );
    expect(api.request.mock.calls[0][0]).toBe(
      `${SECRETS}?labelSelector=evocloud.dev%2Fcloud%3Daws`
    );
  });

  it('leave out other Secrets of the cloud', async () => {
    cluster([described('aws-network-web-outputs'), work]);
    const { accounts } = await accountsOf(aws, 'flux-system', []);
    expect(accounts.map(a => a.id)).toEqual(['work']);
  });

  it('count one that was made by hand, without a label', async () => {
    cluster([], { 'aws-credentials': described('aws-credentials') });
    const { accounts } = await accountsOf(aws, 'flux-system', []);
    expect(accounts).toMatchObject([{ id: '', label: 'First account', state: 'connected' }]);
  });

  it('include one whose key is gone while orders are on it', async () => {
    cluster([first]);
    const { accounts } = await accountsOf(aws, 'flux-system', ['', 'work']);
    expect(accounts.map(a => [a.id, a.label, a.state])).toEqual([
      ['', 'Account 1', 'connected'],
      ['work', 'Work', 'missing'],
    ]);
  });

  it('are those with orders for who may not list them', async () => {
    cluster(403, { 'aws-credentials-work': work, 'aws-credentials': 403 });
    const found = await accountsOf(aws, 'flux-system', ['work']);
    expect(found.complete).toBe(false);
    expect(found.accounts).toMatchObject([
      { id: '', state: 'unknown' },
      { id: 'work', state: 'connected' },
    ]);
  });

  it('are none, and have nowhere to go without the namespace', async () => {
    cluster([], { 'flux-system': {} });
    expect(await accountsOf(aws, 'flux-system', [])).toMatchObject({
      accounts: [],
      homeless: false,
    });
    cluster(404);
    expect((await accountsOf(aws, 'flux-system', [])).homeless).toBe(true);
  });

  const others = [
    { id: '', label: 'Personal', account: 'account 1', settings: { AWS_REGION: 'eu-west-1' } },
  ] as unknown as Account[];

  it('have names of their own', () => {
    expect(nameProblem(' personal ', others)).toMatch(/already/);
    expect(nameProblem('Work', others)).toBeNull();
    expect(nameProblem('x'.repeat(31), others)).toMatch(/30/);
  });

  it('are not added twice, unless for another region', () => {
    expect(twinOf(others, 'account 1', { AWS_REGION: 'eu-west-1' })).toBe(others[0]);
    expect(twinOf(others, 'account 1', { AWS_REGION: 'us-east-1' })).toBeUndefined();
    expect(twinOf(others, 'account 2', { AWS_REGION: 'eu-west-1' })).toBeUndefined();
    // Hetzner does not say whose token it is.
    expect(twinOf([{ ...others[0], account: null }], null, {})).toBeUndefined();
  });

  it('can be called something else', async () => {
    await renameAccount(aws, 'flux-system', 'work', ' Client A ');
    const [path, sent] = api.patch.mock.calls[0];
    expect(path).toBe(`${SECRETS}/aws-credentials-work`);
    expect(sent.metadata.annotations).toEqual({ 'evocloud.dev/account-name': 'Client A' });
    expect(sent).not.toHaveProperty('stringData');
  });
});

describe('a key', () => {
  it('replaces the one before', async () => {
    api.patch.mockResolvedValue({});
    await saveKey(hetzner, 'flux-system', { HCLOUD_TOKEN: ' abc ' }, { account: null });
    const [path, sent] = api.patch.mock.calls[0];
    expect(path).toBe(`${SECRETS}/hcloud-credentials`);
    expect(sent.stringData).toEqual({ HCLOUD_TOKEN: 'abc' });
    expect(sent.metadata.annotations['evocloud.dev/checked']).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('is made when there was none, and says nothing it does not know', async () => {
    api.patch.mockRejectedValue({ status: 404 });
    await saveKey(hetzner, 'flux-system', { HCLOUD_TOKEN: 'abc' }, null);
    const [path, sent] = api.post.mock.calls[0];
    expect(path).toBe(SECRETS);
    expect(sent).toMatchObject({ kind: 'Secret', metadata: { name: 'hcloud-credentials' } });
    expect(Object.keys(sent.metadata.annotations)).toEqual(['evocloud.dev/settings']);
  });

  it('of another account goes beside the first, and never over one that is there', async () => {
    api.post.mockResolvedValue({});
    const account = { id: 'work', name: 'Work', isNew: true };
    await saveKey(hetzner, 'flux-system', { HCLOUD_TOKEN: 'abc' }, null, account);
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post.mock.calls[0][1].metadata).toMatchObject({
      name: 'hcloud-credentials-work',
      labels: { 'evocloud.dev/cloud': 'hetzner' },
      annotations: { 'evocloud.dev/account-name': 'Work' },
    });
    api.post.mockRejectedValue({ status: 409 });
    await expect(
      saveKey(hetzner, 'flux-system', { HCLOUD_TOKEN: 'abc' }, null, account)
    ).rejects.toEqual({ status: 409 });
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('keeps the name of its account when it is replaced', async () => {
    api.patch.mockResolvedValue({});
    await saveKey(hetzner, 'flux-system', { HCLOUD_TOKEN: 'abc' }, null, { id: 'work', name: '' });
    const [path, sent] = api.patch.mock.calls[0];
    expect(path).toBe(`${SECRETS}/hcloud-credentials-work`);
    expect(sent.metadata.annotations).not.toHaveProperty('evocloud.dev/account-name');
  });

  it('never ends up beside its Secret', async () => {
    api.patch.mockResolvedValue({});
    const values = { AWS_ACCESS_KEY_ID: 'AKIA1', AWS_SECRET_ACCESS_KEY: 's3', AWS_REGION: 'r' };
    await saveKey(aws, 'flux-system', values, { account: 'account 1' });
    const { metadata } = api.patch.mock.calls[0][1];
    expect(JSON.stringify(metadata)).not.toMatch(/AKIA1|s3/);
    expect(metadata.annotations['evocloud.dev/settings']).toBe('{"AWS_REGION":"r"}');
  });

  it('brings along what the modules need to know from it', async () => {
    api.patch.mockResolvedValue({});
    const file = JSON.stringify({
      type: 'service_account',
      project_id: 'demo',
      client_email: 'a@b',
      private_key: 'k',
    });
    const values = { 'credentials.json': file, GOOGLE_REGION: 'europe-west1' };
    await saveKey(google, 'flux-system', values, null);
    expect(api.patch.mock.calls[0][1].stringData).toMatchObject({ GOOGLE_PROJECT: 'demo' });
  });

  it('is deleted by its own name', async () => {
    await forgetKey(aws, 'flux-system');
    expect(api.remove).toHaveBeenLastCalledWith(`${SECRETS}/aws-credentials`);
    await forgetKey(aws, 'flux-system', 'work');
    expect(api.remove).toHaveBeenLastCalledWith(`${SECRETS}/aws-credentials-work`);
  });
});
