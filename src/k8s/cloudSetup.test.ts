import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cloudSetup,
  install,
  installProblem,
  isIncomplete,
  mayInstall,
  PROGRAMS,
} from './cloudSetup';

const api = vi.hoisted(() => ({ request: vi.fn(), patch: vi.fn(), post: vi.fn() }));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => api);

const [flux, tofu] = PROGRAMS;
const deployment = (image: string, availableReplicas?: number) => ({
  spec: { template: { spec: { containers: [{ image }] } } },
  status: { availableReplicas },
});

/** A cluster, by path. A number is the error it answers with. */
let cluster: Record<string, any>;
const DEPLOYMENTS = '/apis/apps/v1/deployments';

beforeEach(() => {
  api.patch.mockReset().mockResolvedValue({});
  api.post.mockReset();
  cluster = {
    [DEPLOYMENTS]: {
      items: [
        deployment('ghcr.io/fluxcd/source-controller:v1.10.3', 1),
        deployment('ghcr.io/flux-iac/tofu-controller:v0.17.0', 3),
      ],
    },
    '/version': { gitVersion: 'v1.37.0' },
    [`${flux.kind}?limit=1`]: { items: [] },
    [`${tofu.kind}?limit=1`]: { items: [] },
  };
  api.request.mockImplementation(async (path: string) => {
    const answer = cluster[path];
    if (typeof answer === 'number') {
      throw { status: answer };
    }
    return answer;
  });
});

describe('what a cluster needs before anything can be ordered', () => {
  it('is nothing when both programs run', async () => {
    const setup = await cloudSetup();
    expect(setup).toEqual({
      states: { flux: 'running', tofu: 'running' },
      kindless: [],
      tooOld: null,
    });
    expect(isIncomplete(setup)).toBe(false);
  });

  it('is both on an empty cluster', async () => {
    cluster[DEPLOYMENTS] = { items: [] };
    cluster[`${flux.kind}?limit=1`] = 404;
    cluster[`${tofu.kind}?limit=1`] = 404;
    const setup = await cloudSetup();
    expect(setup.states).toEqual({ flux: 'missing', tofu: 'missing' });
    expect(setup.kindless).toEqual(['flux', 'tofu']);
    expect(isIncomplete(setup)).toBe(true);
  });

  it('notices kinds without the program that acts on them', async () => {
    cluster[DEPLOYMENTS].items.pop();
    const setup = await cloudSetup();
    expect(setup.states).toEqual({ flux: 'running', tofu: 'missing' });
    expect(setup.kindless).toEqual([]);
  });

  it('waits for a program that is still starting', async () => {
    cluster[DEPLOYMENTS].items[1] = deployment('ghcr.io/flux-iac/tofu-controller:v0.17.0');
    const setup = await cloudSetup();
    expect(setup.states.tofu).toBe('starting');
    expect(isIncomplete(setup)).toBe(true);
  });

  it('claims nothing where the user may not look', async () => {
    cluster[DEPLOYMENTS] = 403;
    cluster[`${flux.kind}?limit=1`] = 403;
    cluster['/version'] = 403;
    const setup = await cloudSetup();
    expect(setup.states).toEqual({ flux: 'unknown', tofu: 'unknown' });
    expect(isIncomplete(setup)).toBe(false);
  });

  it.each([
    ['registry.local:5000/mirror/source-controller@sha256:ab', true],
    ['source-controller', true],
    ['ghcr.io/acme/my-source-controller:v1', false],
    ['ghcr.io/fluxcd/source-controller-exporter:v1', false],
  ])('recognises Flux by its image: %s', (image, is) => {
    expect(flux.image.test(image)).toBe(is);
  });

  it('knows tofu-controller by its older name', () => {
    expect(tofu.image.test('ghcr.io/weaveworks/tf-controller:v0.15.1')).toBe(true);
  });

  it.each([
    ['v1.34.9', '1.34'],
    ['v1.35.0-eks-1', null],
    ['v1.9.0', '1.9'],
    [undefined, null],
  ])('says when Kubernetes %s is too old for the newest Flux', async (gitVersion, tooOld) => {
    cluster['/version'] = { gitVersion };
    expect((await cloudSetup()).tooOld).toBe(tooOld);
  });
});

describe('installing with the button', () => {
  const written = () => api.patch.mock.calls.map(([path]) => path.split('?')[0] as string);

  it('puts all of Flux on the cluster, each thing after what it needs', async () => {
    const progress = vi.fn();
    await install('flux', progress);
    const paths = written();
    expect(paths[0]).toBe('/api/v1/namespaces/flux-system');
    const first = (part: string) => paths.findIndex(path => path.includes(part));
    expect(first('/customresourcedefinitions/')).toBeLessThan(first('/deployments/'));
    expect(first('/serviceaccounts/')).toBeLessThan(first('/deployments/'));
    expect(paths).toContain('/apis/apps/v1/namespaces/flux-system/deployments/source-controller');
    expect(progress).toHaveBeenLastCalledWith(paths.length - 1, paths.length);
  });

  it('has Flux install tofu-controller', async () => {
    await install('tofu', vi.fn());
    expect(written().map(path => path.split('/').slice(-2).join('/'))).toEqual([
      'helmrepositories/tofu-controller',
      'helmreleases/tofu-controller',
    ]);
  });

  it('applies like kubectl, without taking over what others set', async () => {
    await install('tofu', vi.fn());
    const [path, , , options] = api.patch.mock.calls[0];
    expect(path).toMatch(/\?fieldManager=evocloud$/);
    expect(options.headers['Content-Type']).toBe('application/apply-patch+yaml');
  });

  it('stops at the first thing refused', async () => {
    api.patch.mockResolvedValueOnce({}).mockRejectedValueOnce({ status: 409 });
    await expect(install('flux', vi.fn())).rejects.toEqual({ status: 409 });
    expect(api.patch).toHaveBeenCalledTimes(2);
  });

  it('has the same version in the button and the command', () => {
    PROGRAMS.forEach(({ version, command }) => expect(command).toContain(`/v${version}/`));
  });

  it('is for admins of the whole cluster', async () => {
    api.post.mockResolvedValueOnce({ status: { allowed: false } });
    expect(await mayInstall()).toBe(false);
    expect(api.post.mock.calls[0][1].spec.resourceAttributes).toEqual({
      group: '*',
      resource: '*',
      verb: '*',
    });
  });

  it('passes on why tofu-controller did not install', async () => {
    const path =
      '/apis/helm.toolkit.fluxcd.io/v2/namespaces/flux-system/helmreleases/tofu-controller';
    cluster[path] = {
      status: {
        conditions: [{ type: 'Ready', status: 'False', reason: 'X', message: 'no chart' }],
      },
    };
    expect(await installProblem()).toBe('no chart');
    cluster[path] = 404;
    expect(await installProblem()).toBeNull();
  });
});
