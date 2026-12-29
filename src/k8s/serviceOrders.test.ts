import { patch, post, put, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankForm } from '../clouds/form';
import { SERVICES } from '../services';
import { databaseOf, NOTHING_BEHIND } from './databases';
import { questionsOf, Room } from './room';
import {
  changeService,
  formNow,
  newPassword,
  placeService,
  serviceObjects,
  serviceOrdersOf,
  waitingFor,
} from './serviceOrders';
import { FoundPrograms, installedAs, installOf } from './servicePrograms';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  request: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

const service = (id: string) => SERVICES.find(s => s.id === id)!;
const formOf = (id: string, answers = {}) => ({
  ...blankForm(service(id)),
  name: 'orders',
  namespace: 'shop',
  ...answers,
});
const called = (mock: any) => mock.mock.calls.map(([path]: [string]) => path);

/** An order of it as the cluster has it, and everything it is made of behind `request`. */
function onCluster(id: string, answers = {}) {
  const objects: any[] = serviceObjects(service(id), formOf(id, answers), 'admin').map(o => ({
    ...o,
    metadata: { ...o.metadata, resourceVersion: '7', creationTimestamp: '2026-12-28T10:00:00Z' },
  }));
  vi.mocked(request).mockImplementation(async (path: string) =>
    JSON.parse(JSON.stringify(objects.find(o => path.endsWith(`/${o.metadata.name}`))))
  );
  const main = objects.find(o => o.kind === service(id).main)!;
  return serviceOrdersOf([databaseOf(service(id).engine, main, NOTHING_BEHIND)])[0];
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(post).mockImplementation(async (path: string) =>
    path.includes('selfsubjectreviews')
      ? { status: { userInfo: { username: 'admin' } } }
      : { metadata: { uid: 'u1' } }
  );
  vi.mocked(remove).mockResolvedValue({});
});

describe('ordering', () => {
  it('has one object own the others, so deleting it deletes them', async () => {
    await placeService(service('clickhouse'), formOf('clickhouse', { copies: '2' }));
    const [, secret, , keeper] = vi.mocked(post).mock.calls as any[];
    expect(secret[0]).toBe('/api/v1/namespaces/shop/secrets');
    expect(secret[1].stringData.password).toHaveLength(32);
    const owner = {
      apiVersion: 'clickhouse.altinity.com/v1',
      kind: 'ClickHouseInstallation',
      name: 'orders',
      uid: 'u1',
    };
    expect(patch).toHaveBeenCalledWith('/api/v1/namespaces/shop/secrets/orders-login', {
      metadata: { ownerReferences: [owner] },
    });
    expect(keeper[1].metadata.ownerReferences).toEqual([owner]);
  });

  it('keeps the labels of a part when it adds the owner', async () => {
    await placeService(service('kafka'), formOf('kafka'));
    const pool = vi.mocked(post).mock.calls[2] as any[];
    expect(pool[1].metadata.labels).toEqual({ 'strimzi.io/cluster': 'orders' });
  });

  it('takes back what was written when the rest is refused', async () => {
    const refusal = Object.assign(new Error('no'), { status: 403 });
    vi.mocked(post).mockImplementation(async (path: string) => {
      if (path.endsWith('kafkausers')) {
        throw refusal;
      }
      return { metadata: { uid: 'u1' } };
    });
    await expect(placeService(service('kafka'), formOf('kafka'))).rejects.toBe(refusal);
    expect(called(remove)).toEqual([
      '/apis/kafka.strimzi.io/v1/namespaces/shop/kafkanodepools/orders-pool',
      '/apis/kafka.strimzi.io/v1/namespaces/shop/kafkas/orders',
    ]);
  });

  it('never deletes what was there before', async () => {
    vi.mocked(post).mockRejectedValue(Object.assign(new Error('exists'), { status: 409 }));
    await expect(placeService(service('postgresql'), formOf('postgresql'))).rejects.toThrow();
    expect(remove).not.toHaveBeenCalled();
  });

  it('makes a new password of letters and numbers each time', () => {
    expect(newPassword()).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(newPassword()).not.toBe(newPassword());
  });
});

describe('reading orders', () => {
  it('lists only what was ordered here', () => {
    const order = onCluster('postgresql', { purpose: 'The shop' });
    expect(order).toMatchObject({
      purpose: 'The shop',
      orderedBy: 'admin',
      key: expect.any(String),
    });
    const record = JSON.parse(JSON.stringify(order.db.record));
    delete record.metadata.labels;
    expect(serviceOrdersOf([databaseOf('postgres', record, NOTHING_BEHIND)])).toEqual([]);
  });

  it('says starting while its program is quiet, and unknown when that lasts', () => {
    const { db } = onCluster('postgresql');
    const at = (time: string) => serviceOrdersOf([db], Date.parse(time))[0].state.label;
    expect(at('2026-12-28T10:01:00Z')).toBe('Starting');
    expect(at('2026-12-28T11:00:00Z')).toBe('Unknown');
  });

  it('says so while it is being deleted', () => {
    const { db } = onCluster('postgresql');
    db.record.metadata.deletionTimestamp = '2026-12-28T10:05:00Z';
    expect(serviceOrdersOf([db])[0].state.label).toBe('Being deleted');
  });
});

describe('changing', () => {
  it.each(SERVICES.map(s => s.id))('writes nothing for %s when nothing is new', async id => {
    const order = onCluster(id);
    const before = await formNow(order);
    await changeService(order, before, { ...before });
    expect(put).not.toHaveBeenCalled();
  });

  it('writes a bigger disk of Kafka to its pool, and keeps the answers', async () => {
    const order = onCluster('kafka');
    const before = await formNow(order);
    await changeService(order, before, { ...before, storage: '50' });
    const calls = vi.mocked(put).mock.calls as any[];
    const pool = calls.find(([, o]) => o.kind === 'KafkaNodePool')[1];
    expect(pool.spec.storage.volumes[0].size).toBe('50Gi');
    expect(pool.metadata.resourceVersion).toBe('7');
    const kafka = calls.find(([, o]) => o.kind === 'Kafka')[1];
    expect(kafka.spec).toEqual(order.db.record.spec);
  });

  it('leaves alone what somebody else changed meanwhile', async () => {
    const order = onCluster('postgresql');
    const before = await formNow(order);
    const now = JSON.parse(JSON.stringify(order.db.record));
    now.spec.instances = 2;
    now.spec.postgresql.parameters.max_connections = '300';
    vi.mocked(request).mockResolvedValue(now);
    await changeService(order, before, { ...before, storage: 30 });
    const [, sent] = vi.mocked(put).mock.calls[0] as any[];
    expect(sent.spec).toMatchObject({ instances: 2, storage: { size: '30Gi' } });
    expect(sent.spec.postgresql.parameters.max_connections).toBe('300');
  });
});

describe('questions on this cluster', () => {
  const room = (more: Partial<Room> = {}): Room => ({
    namespaces: ['ops', 'shop'],
    disks: [{ name: 'standard', isDefault: true, canGrow: true }],
    ...more,
  });
  const ask = (where: Room, serves: (name: string) => boolean = () => true, before: any = null) =>
    Object.fromEntries(
      questionsOf(service('postgresql'), where, serves, before).map(f => [f.key, f as any])
    );

  it('offers only the namespaces its program looks after', () => {
    const { namespace } = ask(room(), name => name === 'ops');
    expect(namespace.choices).toEqual([{ value: 'ops', label: 'ops' }]);
    expect(namespace.hint).toContain('only looks after this one');
    expect(ask(room()).namespace.problem('')).toBe('Pick one.');
  });

  it('asks for the kind of disk only where there is a choice', () => {
    const slow = { name: 'slow', isDefault: false, canGrow: false };
    expect(ask(room())).not.toHaveProperty('disks');
    expect(ask(room({ disks: null }))).not.toHaveProperty('disks');
    expect(ask(room({ disks: [slow] })).disks.problem('')).toBe('Pick one.');
    expect(ask(room({ disks: [] })).disks.problem('')).toContain('no disks');
    expect(ask(room({ disks: [...room().disks!, slow] })).disks.problem('')).toBe(null);
  });

  it('does not offer a bigger disk where disks cannot grow', () => {
    const stuck = room({ disks: [{ name: 'standard', isDefault: true, canGrow: false }] });
    const before = { copies: '1', size: 'small', storage: 10 };
    expect(ask(stuck, undefined, before).storage.editable).toBe(false);
    expect(ask(room(), undefined, before).storage.editable).toBe(true);
    expect(ask(stuck).storage.hint({})).toContain('cannot be made bigger');
  });

  it('keeps a setting made elsewhere as a choice', () => {
    const { copies, size } = ask(room(), undefined, { copies: '2', size: 'custom', storage: 10 });
    expect(copies.choices[0].value).toBe('2');
    expect(size.choices[0].label).toBe('As it is now');
  });
});

describe('why it waits', () => {
  const pod = (status: object) => ({ status });
  it('says what the cluster says, but not what passes by itself', () => {
    const unplaced = pod({
      conditions: [{ type: 'PodScheduled', status: 'False', message: 'Insufficient memory' }],
    });
    const pulling = pod({
      containerStatuses: [{ state: { waiting: { reason: 'ErrImagePull' } } }],
    });
    const usual = pod({
      containerStatuses: [{ state: { waiting: { reason: 'ContainerCreating' } } }],
    });
    expect(waitingFor([usual, unplaced])).toBe('Insufficient memory');
    expect(waitingFor([pulling])).toBe('ErrImagePull');
    expect(waitingFor([usual, pod({})])).toBe(null);
  });
});

/** Nothing runs but cert-manager, unless said otherwise. */
const foundHere = (more: Partial<FoundPrograms> = {}): FoundPrograms => ({
  programs: Object.fromEntries(
    SERVICES.map(({ id }) => [id, { state: 'missing', serves: () => true }])
  ),
  flux: 'running',
  hasCertManager: true,
  ...more,
});

describe('what is installed along with it', () => {
  const releases = (id: string, found: FoundPrograms) =>
    (installOf(service(id), found) as any[])
      .map(({ object }) => object)
      .filter(({ kind }) => kind === 'HelmRelease');

  it('is cert-manager where that is needed and missing, and it waits for it', () => {
    const [first, second] = releases('opensearch', foundHere({ hasCertManager: false }));
    expect(first.metadata.name).toBe('cert-manager');
    expect(second.spec.dependsOn).toEqual([{ name: 'cert-manager', namespace: 'cert-manager' }]);
    const [only, none] = releases('opensearch', foundHere());
    expect(only.spec).not.toHaveProperty('dependsOn');
    expect(none).toBeUndefined();
    expect(releases('redis', foundHere({ hasCertManager: false }))).toHaveLength(1);
  });

  it('is CloudNativePG with DocumentDB, but never a second one', () => {
    const values = (found: FoundPrograms) =>
      releases('documentdb', found)[0].spec.values['cloudnative-pg'];
    expect(values(foundHere())).toEqual({ namespaceOverride: 'cnpg-system' });
    const there = foundHere();
    there.programs.postgresql = { state: 'running', serves: () => true, namespace: 'ops' };
    expect(values(there)).toEqual({ enabled: false, namespaceOverride: 'ops' });
  });
});

it('reads the arguments a program was started with', async () => {
  const { arg } = await installedAs(
    {
      metadata: { namespace: 'ops' },
      spec: {
        template: {
          spec: { containers: [{ image: 'a/b:1', args: ['--watch-namespace=x,y', '--on'] }] },
        },
      },
    },
    /b/
  );
  expect(arg('watch-namespace')).toBe('x,y');
  expect(arg('on')).toBeUndefined();
});

it('installs a program into a namespace of its own, after making it', () => {
  for (const each of SERVICES) {
    const [namespace, , release] = installOf(each, foundHere()) as any[];
    expect(namespace.object.metadata.name).toBe(each.program.chart.namespace);
    expect(release.object.metadata.namespace).toBe(each.program.chart.namespace);
  }
});
