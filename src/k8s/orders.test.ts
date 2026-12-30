import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLES } from '../clouds/samples';
import { Form, RefField } from '../clouds/types';
import {
  approve,
  ATTEMPTS,
  cancel,
  change,
  lastFailure,
  may,
  Modules,
  newestOf,
  orderOf,
  ordersOf,
  place,
  planText,
  readOutput,
  retry,
  shortUser,
  takeFrom,
  usersOf,
} from './orders';

const api = vi.hoisted(() => ({
  request: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => api);
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

beforeEach(() => {
  Object.values(api).forEach(fn => fn.mockReset());
});

const modules: Modules = {
  kind: 'GitRepository',
  name: 'evocloud-tf-modules',
  namespace: 'flux-system',
  path: 'hcloud-provider-modules/',
};
const sampleOf = (id: string) => SAMPLES.find(s => s.id === id)!;
const PATH = '/apis/infra.contrib.fluxcd.io/v1alpha2/namespaces/flux-system/terraforms';

/** An order as the cluster would hand it back. */
function placed(id: string, status?: any, spec = {}, metadata = {}, answers: Form = {}): any {
  const { provider, resource, form } = sampleOf(id);
  const order = orderOf(provider, resource, { ...form, ...answers } as Form, modules, 'ada');
  return {
    ...order,
    metadata: {
      ...order.metadata,
      resourceVersion: '7',
      creationTimestamp: '2026-12-25T10:00:00Z',
      ...metadata,
    },
    spec: { ...order.spec, ...spec },
    status,
  };
}
const server = (...args: any[]) =>
  ordersOf([placed('hetzner/server', ...(args as [any, any, any, any]))])[0];
const ready = (status: string, message = '') => [{ type: 'Ready', status, message, reason: 'x' }];
const secret = (data: Record<string, string>) => ({
  data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, btoa(v)])),
});

describe('an order', () => {
  it('waits for approval, and says deleting it deletes what it made', () => {
    const { spec } = placed('hetzner/server');
    expect(spec).not.toHaveProperty('approvePlan');
    expect(spec.destroyResourcesOnDeletion).toBe(true);
  });

  it('runs the module of what was ordered, with the key by name only', () => {
    expect(placed('hetzner/server').spec).toMatchObject({
      path: 'hcloud-provider-modules/hcloud_server_resource',
      sourceRef: { kind: 'GitRepository', name: 'evocloud-tf-modules' },
      runnerPodTemplate: { spec: { envFrom: [{ secretRef: { name: 'hcloud-credentials' } }] } },
    });
  });

  it('is placed beside the modules, with who asked', async () => {
    api.post.mockResolvedValue({ status: { userInfo: { username: 'ada' } } });
    const { provider, resource, form } = sampleOf('hetzner/server');
    const key = await place(provider, resource, { ...form, purpose: ' Blog ' }, modules);
    expect(key).toBe('flux-system/hetzner-server-demo-01');
    const [path, order] = api.post.mock.calls[1];
    expect(path).toBe(PATH);
    expect(order.metadata.annotations).toMatchObject({
      'evocloud.dev/ordered-by': 'ada',
      'evocloud.dev/purpose': 'Blog',
    });
  });

  it.each(SAMPLES)('reads back as it was filled in: $id', ({ id, form }) => {
    const [order] = ordersOf([JSON.parse(JSON.stringify(placed(id)))]);
    expect(order.form).toEqual({ ...form, purpose: '' });
    expect(order.title).toBe('demo-01');
  });

  it('does not vouch for one that was changed somewhere else', () => {
    const { spec } = placed('hetzner/server');
    const values = structuredClone(spec.values);
    values.hcloud_servers['demo-01'].enable_public_ip = true;
    const changed = server(undefined, { values });
    expect(changed.form).toBeNull();
    expect(changed.facts).toEqual([]);
    expect(server(undefined, { path: 'other/module' }).form).toBeNull();
  });

  it('is left out when nobody ordered it here', () => {
    expect(ordersOf([placed('hetzner/server', undefined, {}, { labels: {} })])).toEqual([]);
  });
});

describe('an account', () => {
  const on = (id: string, account: string) => {
    const { provider, resource, form } = sampleOf(id);
    return orderOf(provider, resource, form as Form, modules, null, account);
  };

  it.each(SAMPLES)('is the one an order says it runs with: $id', ({ id, form }) => {
    const orders = ordersOf([on(id, ''), on(id, 'work')]);
    expect(orders.map(o => o.account).sort()).toEqual(['', 'work']);
    orders.forEach(o => expect(o).toMatchObject({ title: 'demo-01', form }));
  });

  it('can have something of the same name as another', () => {
    const [first, second] = [on('hetzner/server', ''), on('hetzner/server', 'work')];
    expect(first.metadata.name).toBe('hetzner-server-demo-01');
    expect(second.metadata.name).toBe('hetzner-server-work--demo-01');
    // At the cloud both are called what was asked for.
    expect(second.spec.values).toEqual(first.spec.values);
    expect(second.spec.runnerPodTemplate.spec).toEqual({
      envFrom: [{ secretRef: { name: 'hcloud-credentials-work' } }],
    });
  });

  it('stays the same when the order is changed', async () => {
    const json = { ...on('hetzner/server', 'work'), status: {} };
    const [order] = ordersOf([json]);
    await change(order, { ...order.form!, size: 'cx43' });
    const [path, sent] = api.put.mock.calls[0];
    expect(path).toBe(`${PATH}/hetzner-server-work--demo-01`);
    expect(ordersOf([sent])[0].account).toBe('work');
  });
});

describe('the state', () => {
  const plan = 'plan-main-1';

  it('follows an order from start to finish', () => {
    expect(server().label).toBe('Work in progress');
    expect(server({ plan: { pending: plan } })).toMatchObject({ state: 'approval', plan });
    const approved = { approvePlan: plan };
    expect(server({ plan: { pending: plan } }, approved).label).toBe('Provisioning');
    const done = server({ plan: { lastApplied: plan }, conditions: ready('True') }, approved);
    expect(done).toMatchObject({ state: 'ready', exists: true, untouched: false });
  });

  it('tells a change from a new order', () => {
    const status = { plan: { pending: plan, lastApplied: 'plan-main-0' } };
    expect(server(status)).toMatchObject({ label: 'Change needs approval', exists: true });
  });

  it('offers no plan made before the last change', () => {
    const status = { plan: { pending: plan }, lastPlannedGeneration: 1 };
    expect(server(status, {}, { generation: 2 })).toMatchObject({ state: 'working', plan: null });
    expect(server(status, {}, { generation: 1 }).state).toBe('approval');
  });

  it('says why one failed', () => {
    expect(server({ conditions: ready('False', 'no such key') })).toMatchObject({
      state: 'failed',
      message: 'no such key',
    });
  });

  it('shows one being deleted whatever else it says', () => {
    const deleted = { deletionTimestamp: '2026-12-26T10:00:00Z' };
    expect(server({ plan: { pending: plan } }, {}, deleted).state).toBe('removing');
  });

  it('knows that something may exist after a change took the approval off', () => {
    expect(server().untouched).toBe(true);
    const annotations = {
      ...placed('hetzner/server').metadata.annotations,
      'evocloud.dev/approved-by': '',
    };
    expect(server(undefined, {}, { annotations }).untouched).toBe(false);
  });
});

describe('what a change answered', () => {
  const plan = 'plan-main-1';
  const at = (resourceVersion: string, spec = {}, uid = 'u-1') =>
    placed('hetzner/server', { plan: { pending: plan } }, spec, { uid, resourceVersion });
  const stateIn = (listed: any[], written: any[]) =>
    ordersOf(newestOf(listed, written)).map(o => o.label);

  it('counts at once, before the list knows of it', () => {
    expect(stateIn([at('9')], [])).toEqual(['Needs approval']);
    expect(stateIn([at('9')], [at('10', { approvePlan: plan })])).toEqual(['Provisioning']);
  });

  it('gives way to whatever happened since', () => {
    const failed = { ...at('11'), status: { conditions: ready('False', 'no') } };
    expect(stateIn([failed], [at('10', { approvePlan: plan })])).toEqual(['Failed']);
  });

  it('is of that order alone, and does not bring back one that is gone', () => {
    const approved = at('10', { approvePlan: plan });
    expect(stateIn([at('9', {}, 'u-2')], [approved])).toEqual(['Needs approval']);
    expect(stateIn([], [approved])).toEqual([]);
  });
});

describe('approving', () => {
  it('approves the plan on screen, of the order as it was on screen', async () => {
    api.post.mockResolvedValue({ status: { userInfo: { username: 'grace' } } });
    await approve(server({ plan: { pending: 'plan-main-1' } }));
    expect(api.patch).toHaveBeenCalledWith(`${PATH}/hetzner-server-demo-01`, {
      metadata: { resourceVersion: '7', annotations: { 'evocloud.dev/approved-by': 'grace' } },
      spec: { approvePlan: 'plan-main-1' },
    });
  });

  it('is for those the cluster allows', async () => {
    api.post.mockResolvedValue({ status: { allowed: true } });
    await expect(may('patch', 'flux-system')).resolves.toBe(true);
    api.post.mockResolvedValue({ status: { allowed: false } });
    await expect(may('patch', 'flux-system')).resolves.toBe(false);
  });

  it('shows what would be done, where the cluster lets it be read', async () => {
    api.request.mockResolvedValueOnce({ data: { tfplan: '+ create' } });
    await expect(planText(server())).resolves.toBe('+ create');
    api.request.mockRejectedValueOnce({ status: 403 });
    await expect(planText(server())).resolves.toBeNull();
  });
});

describe('changing', () => {
  const approved = () => server({ plan: { lastApplied: 'p' } }, { approvePlan: 'p' });

  it('takes the approval off, so the change waits for a new one', async () => {
    const order = approved();
    await change(order, { ...order.form, size: 'cx43', purpose: '' });
    const [path, sent] = api.put.mock.calls[0];
    expect(path).toBe(`${PATH}/hetzner-server-demo-01`);
    expect(sent.spec).not.toHaveProperty('approvePlan');
    expect(sent.spec.values.hcloud_servers['demo-01'].compute_flavor).toBe('cx43');
    expect(sent.metadata.resourceVersion).toBe('7');
    expect(ordersOf([sent])[0].form).toMatchObject({ size: 'cx43' });
  });

  it('keeps it when only the note is different', async () => {
    const order = approved();
    await change(order, { ...order.form, purpose: 'Shop' });
    const sent = api.put.mock.calls[0][1];
    expect(sent.spec.approvePlan).toBe('p');
    expect(sent.metadata.annotations['evocloud.dev/purpose']).toBe('Shop');
  });
});

it('deletes the order itself', async () => {
  await cancel(server());
  expect(api.patch).not.toHaveBeenCalled();
  expect(api.remove).toHaveBeenCalledWith(`${PATH}/hetzner-server-demo-01`);
});

describe('failing', () => {
  const failed = (failures: number, more = {}, spec = {}) =>
    server(
      { reconciliationFailures: failures, conditions: ready('False', 'no such key'), ...more },
      spec
    );
  const endless = { remediation: undefined };
  const lock = { lock: { pending: 'l-1', lastApplied: 'l-1' } };

  it('is not tried for ever', () => {
    expect(placed('hetzner/server').spec.remediation).toEqual({ retries: ATTEMPTS });
  });

  it('counts the tries', () => {
    expect(failed(1)).toMatchObject({ label: 'Failed, try 1 of 3', stopped: false });
    const again = failed(1, { conditions: ready('Unknown') });
    expect(again).toMatchObject({ state: 'working', label: 'On try 2 of 3' });
    expect(failed(3)).toMatchObject({
      state: 'failed',
      label: 'Stopped after 3 tries',
      stopped: true,
      message: 'no such key',
    });
  });

  it('knows it stopped when the controller still says it is at work', () => {
    const order = failed(3, { conditions: ready('Unknown', 'Reconciliation in progress') });
    expect(order).toMatchObject({ state: 'failed', stopped: true, message: null });
  });

  it('counts without an end on orders from before there was one', () => {
    expect(failed(7, {}, endless)).toMatchObject({
      label: 'Failed, try 7',
      limit: null,
      stopped: false,
    });
    expect(failed(0).label).toBe('Failed');
  });

  it('retries by changing the order, but nothing of what was ordered', async () => {
    await retry(failed(3));
    const [path, { metadata, spec }] = api.patch.mock.calls[0];
    expect(path).toBe(`${PATH}/hetzner-server-demo-01`);
    expect(metadata).toEqual({ resourceVersion: '7' });
    expect(spec).toEqual({ retryInterval: '60s', remediation: { retries: ATTEMPTS } });
    // The next time has to be a change as well.
    await retry(failed(3, {}, spec));
    expect(api.patch.mock.calls[1][1].spec.retryInterval).toBe('1m');
  });

  it('starts counting afresh as soon as it was retried', () => {
    const status = { reconciliationFailures: 3, observedGeneration: 1, ...lock };
    const order = server({ ...status, conditions: ready('False') }, {}, { generation: 2 });
    expect(order).toMatchObject({ state: 'working', label: 'Work in progress', failures: 0 });
    expect(order.lock).toBe(null);
  });

  it('takes away the very lock a try left behind', async () => {
    const order = failed(3, lock, endless);
    expect(order.lock).toBe('l-1');
    await retry(order);
    expect(api.patch.mock.calls[0][1].spec.tfstate).toEqual({
      forceUnlock: 'yes',
      lockIdentifier: 'l-1',
    });
  });

  it('says so while the next try is under way, which will fail on it', () => {
    const order = failed(1, { ...lock, conditions: ready('Unknown') });
    expect(order).toMatchObject({ state: 'working', lock: 'l-1' });
  });

  it('does not blame a lock the next try takes away', () => {
    const named = { tfstate: { forceUnlock: 'yes', lockIdentifier: 'l-1' } };
    expect(failed(1, lock, named)).toMatchObject({ lock: null, message: 'no such key' });
    // Another one since then is news again.
    expect(failed(1, { lock: { pending: 'l-2' } }, named).lock).toBe('l-2');
  });

  it('takes the lock away before deleting, which needs it too', async () => {
    await cancel(failed(3, lock));
    expect(api.patch.mock.calls[0][1].spec.tfstate.lockIdentifier).toBe('l-1');
    expect(api.patch.mock.invocationCallOrder[0]).toBeLessThan(
      api.remove.mock.invocationCallOrder[0]
    );
  });

  it('has all its tries again after a change', async () => {
    const order = failed(3, lock);
    await change(order, { ...order.form, size: 'cx43' });
    const { spec } = api.put.mock.calls[0][1];
    expect(spec).toMatchObject({ retryInterval: '60s', tfstate: { lockIdentifier: 'l-1' } });
  });

  it('is explained by the last warning, where the order no longer says why', async () => {
    api.request.mockResolvedValueOnce({
      items: [
        { message: 'old', lastTimestamp: '2026-12-26T10:00:00Z' },
        { message: 'new', lastTimestamp: null, eventTime: '2026-12-26T11:00:00.000000Z' },
      ],
    });
    expect(await lastFailure(failed(3))).toBe('new');
    api.request.mockRejectedValueOnce(new Error('403'));
    expect(await lastFailure(failed(3))).toBe(null);
  });
});

describe('what one order takes from another', () => {
  const field = (id: string, key: string) =>
    sampleOf(id).resource.fields.find(f => f.key === key) as RefField;

  it('comes from what the module handed back', async () => {
    api.request.mockResolvedValue(secret({ vpc_id: '11833724', vpc_ip_range: '10.0.0.0/16' }));
    const [network] = ordersOf([placed('hetzner/network')]);
    await expect(takeFrom(field('hetzner/subnet', 'network'), network)).resolves.toEqual({
      from: 'hetzner-network-demo-01',
      title: 'demo-01',
      id: '11833724',
      range: '10.0.0.0/16',
    });
  });

  it('or from its form, without reading any Secret', async () => {
    const taken = await takeFrom(field('hetzner/disk', 'server'), server());
    expect(taken).toMatchObject({ name: 'demo-01', location: 'hel1' });
    expect(api.request).not.toHaveBeenCalled();
  });

  it('keeps a map whole', async () => {
    const map = '{"a":"subnet-1"}';
    api.request.mockResolvedValue(secret({ public_subnet_ids: map, private_subnet_ids: '{}' }));
    const [subnet] = ordersOf([placed('aws/subnet')]);
    const taken = await takeFrom(field('aws/route', 'subnet'), subnet);
    expect(taken).toMatchObject({ public: map, private: '{}' });
  });

  it('is nothing while the module has not said it', async () => {
    api.request.mockResolvedValue(secret({ vpc_id: '1' }));
    const [network] = ordersOf([placed('hetzner/network')]);
    await expect(takeFrom(field('hetzner/subnet', 'network'), network)).resolves.toBeNull();
  });

  it('is remembered, so what is in use is not deleted', () => {
    const network = { from: 'hetzner-network-demo-01', id: '1', range: '10.0.0.0/16' };
    const orders = ordersOf([
      placed('hetzner/network'),
      placed('hetzner/server', undefined, {}, {}, { network }),
    ]);
    const net = orders.find(o => o.resource.id === 'network')!;
    expect(usersOf(net, orders).map(o => o.name)).toEqual(['hetzner-server-demo-01']);
  });
});

it('reads outputs, which are text as it is and JSON for the rest', () => {
  expect(readOutput('vpc-1')).toBe('vpc-1');
  expect(readOutput('11833724')).toBe('11833724');
  expect(readOutput('{"web":"1.2.3.4","db":""}')).toBe('1.2.3.4');
  expect(readOutput('-----BEGIN KEY-----\nx')).toBe('-----BEGIN KEY-----\nx');
});

it('shortens a service account', () => {
  expect(shortUser('system:serviceaccount:kube-system:headlamp')).toBe('headlamp (kube-system)');
  expect(shortUser('ada')).toBe('ada');
});
