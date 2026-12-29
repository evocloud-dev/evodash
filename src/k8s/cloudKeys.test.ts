import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVIDERS } from '../clouds';
import { addModules, connectionOf, forgetKey, homeOf, saveKey, sourceOf } from './cloudKeys';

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

describe('a key', () => {
  it('is looked for without being read', async () => {
    api.request.mockResolvedValue({
      metadata: {
        annotations: {
          'evocloud.dev/account': 'account 1',
          'evocloud.dev/settings': '{"AWS_REGION":"eu-west-1"}',
        },
      },
    });
    await expect(connectionOf(aws, 'flux-system')).resolves.toEqual({
      state: 'connected',
      account: 'account 1',
      checked: null,
      settings: { AWS_REGION: 'eu-west-1' },
      homeless: false,
    });
    expect(api.request.mock.calls[0][1].headers.Accept).toContain('PartialObjectMetadata');
  });

  it('is missing, or not for this user to see', async () => {
    api.request.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({});
    expect(await connectionOf(aws, 'flux-system')).toMatchObject({
      state: 'missing',
      homeless: false,
    });
    api.request.mockRejectedValueOnce({ status: 403 });
    expect((await connectionOf(aws, 'flux-system')).state).toBe('unknown');
  });

  it('has nowhere to go without its namespace', async () => {
    api.request.mockRejectedValue({ status: 404 });
    expect((await connectionOf(aws, 'flux-system')).homeless).toBe(true);
    expect(api.request).toHaveBeenLastCalledWith('/api/v1/namespaces/flux-system');
  });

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
    expect(api.remove).toHaveBeenCalledWith(`${SECRETS}/aws-credentials`);
  });
});
