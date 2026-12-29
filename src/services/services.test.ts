import { describe, expect, it, vi } from 'vitest';
import { blankForm, problemsIn } from '../clouds/form';
import { Form } from '../clouds/types';
import { databaseOf, NOTHING_BEHIND } from '../k8s/databases';
import { serviceObjects } from '../k8s/serviceOrders';
import { GROUPS } from '../pages/selfCheckout/products';
import { SERVICES } from '.';
import { ofKind } from './shared';
import { Installed, Service } from './types';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({}));
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

const filled = (service: Service, answers: Form = {}): Form => ({
  ...blankForm(service),
  name: 'orders',
  namespace: 'shop',
  ...answers,
});

const written = (service: Service, answers?: Form) =>
  serviceObjects(service, filled(service, answers), 'admin');

const service = (id: string) => SERVICES.find(s => s.id === id)!;

const installed = (env: Record<string, string>, own = 'ops', config?: string): Installed => ({
  own,
  env: name => env[name],
  arg: name => env[`--${name}`],
  configs: config === undefined ? [] : [{ 'config.yaml': config }],
});

describe.each(SERVICES.map(s => [s.id, s] as [string, Service]))('%s', (id, service) => {
  const choices = service.fields.find(f => f.key === 'copies') as any;
  const most = choices.choices[choices.choices.length - 1].value;

  it('has a card', () => {
    const cards = GROUPS.find(g => g.id === 'paas-services')!.sections.flatMap(s => s.products);
    expect(cards.map(c => c.id)).toContain(id);
  });

  it('can be ordered with a name and a namespace alone', () => {
    expect(problemsIn(service, 30, filled(service), { others: [], before: null })).toEqual({});
  });

  it.each(['1', most])('reads back what was ordered, with %s copies', copies => {
    for (const { value: size } of (service.fields.find(f => f.key === 'size') as any).choices) {
      const answers = { copies, size, storage: 37 };
      expect(service.read(written(service, answers))).toMatchObject(answers);
    }
  });

  it('writes only what is new when it is changed', () => {
    const before = written(service);
    const after = JSON.parse(JSON.stringify(before));
    after.forEach((object: any) => service.set(object, {}));
    expect(after).toEqual(before);
    after.forEach((object: any) => service.set(object, { storage: 99 }));
    expect(service.read(after)).toEqual({ ...service.read(before), storage: 99 });
  });

  it('is read the same way by the Databases page', () => {
    const objects = written(service, { copies: most, storage: 5 });
    const db = databaseOf(service.engine, ofKind(objects, service.main), {
      ...NOTHING_BEHIND,
      nodePools: objects.filter(o => o.kind === 'KafkaNodePool'),
    });
    expect(db.copies).toBe(Number(most));
    expect(db.storage?.bytes).toBe(Number(most) * 5 * 2 ** 30);
    expect(db.secret ?? service.login('orders')).toBe(service.login('orders'));
    // An address handed to an app is one the page shows as well.
    for (const { value } of service.settings('orders', 'shop')) {
      const address = /[\w.-]+\.svc:\d+/.exec(value ?? '')?.[0];
      if (address && db.addresses.length) {
        expect(db.addresses.map(a => a.address)).toContain(address);
      }
    }
  });

  it('puts everything in the chosen namespace, on the chosen disks', () => {
    const objects = written(service, { copies: most, disks: 'fast' });
    expect(objects.every(o => o.metadata.namespace === 'shop')).toBe(true);
    const text = JSON.stringify(objects);
    expect(text).toContain('"fast"');
    expect(JSON.stringify(written(service))).not.toMatch(/storageClass|"class"/);
  });

  it('uses only settings listed before in the address it hands out', () => {
    const known: string[] = [];
    for (const { name, value = '' } of service.settings('orders', 'shop')) {
      for (const [, used] of value.matchAll(/\$\((\w+)\)/g)) {
        expect(known).toContain(used);
      }
      known.push(name);
    }
  });

  it('marks the one that owns the rest, and shows no password', () => {
    const objects = written(service, { copies: most });
    const marked = objects.filter(o => o.metadata.labels?.['evocloud.dev/service']);
    expect(marked.map(o => o.kind)).toEqual([service.main]);
    for (const secret of objects.filter(o => o.kind === 'Secret')) {
      expect(secret.stringData).not.toHaveProperty('password');
    }
  });

  it('is installed so that it looks after every namespace', () => {
    expect(service.program.chart.version).toMatch(/^\d+\.\d+\.\*$/);
  });
});

describe('where a program looks', () => {
  const at = (id: string, where: Installed, namespace = 'shop') =>
    service(id).program.serves(where)(namespace);

  it('is everywhere for PostgreSQL and RabbitMQ unless told otherwise', () => {
    expect(at('postgresql', installed({}))).toBe(true);
    expect(at('postgresql', installed({ WATCH_NAMESPACE: 'data, shop' }))).toBe(true);
    expect(at('postgresql', installed({ WATCH_NAMESPACE: 'data' }))).toBe(false);
    expect(at('rabbitmq', installed({}))).toBe(true);
    expect(at('rabbitmq', installed({ OPERATOR_SCOPE_NAMESPACE: 'data' }))).toBe(false);
  });

  it('is everywhere for the caches, DocumentDB and OpenSearch unless told otherwise', () => {
    for (const id of ['redis', 'dragonfly', 'documentdb', 'opensearch']) {
      expect(at(id, installed({}))).toBe(true);
    }
    expect(at('redis', installed({ WATCH_NAMESPACE: 'data' }))).toBe(false);
    expect(at('dragonfly', installed({ WATCH_NAMESPACE: 'data,shop' }))).toBe(true);
    expect(at('opensearch', installed({ '--watch-namespace': 'data' }))).toBe(false);
  });

  it('is its own namespace for Kafka, as EvoCloud installs it', () => {
    expect(at('kafka', installed({ STRIMZI_NAMESPACE: 'ops' }))).toBe(false);
    expect(at('kafka', installed({ STRIMZI_NAMESPACE: 'ops' }), 'ops')).toBe(true);
    expect(at('kafka', installed({ STRIMZI_NAMESPACE: '*' }))).toBe(true);
  });

  it('is its own namespace for ClickHouse, unless it is in kube-system or told otherwise', () => {
    const empty = 'watch:\n  namespaces:\n    include: []\n    exclude: []\n';
    expect(at('clickhouse', installed({}, 'ops', empty))).toBe(false);
    expect(at('clickhouse', installed({}, 'ops', empty), 'ops')).toBe(true);
    expect(at('clickhouse', installed({}, 'kube-system', empty))).toBe(true);
    expect(at('clickhouse', installed({ WATCH_NAMESPACES: '' }, 'ops', empty))).toBe(true);
    expect(at('clickhouse', installed({ WATCH_NAMESPACE: 'shop' }, 'ops', empty))).toBe(true);
    const some = 'watch:\n  namespaces:\n    include: [".*"]\n    exclude: ["shop-.*"]\n';
    expect(at('clickhouse', installed({}, 'ops', some))).toBe(true);
    expect(at('clickhouse', installed({}, 'ops', some), 'shop-old')).toBe(false);
  });
});

describe('questions', () => {
  const problems = (id: string, answers: Form, before: Form | null = null) =>
    problemsIn(service(id), 30, filled(service(id), answers), { others: [], before });

  it('refuses names PostgreSQL keeps for itself', () => {
    expect(problems('postgresql', { database: 'postgres' })).toHaveProperty('database');
    expect(problems('postgresql', { database: 'pg_mine' })).toHaveProperty('database');
    expect(problems('postgresql', { database: 'Shop' })).toHaveProperty('database');
    expect(problems('postgresql', { database: 'shop_2' })).toEqual({});
  });

  it('refuses a smaller disk, and fewer copies of RabbitMQ', () => {
    const before = { copies: '3', storage: 20 };
    expect(problems('rabbitmq', { copies: '3', storage: 10 }, before)).toHaveProperty('storage');
    expect(problems('rabbitmq', { copies: '1', storage: 20 }, before)).toHaveProperty('copies');
    expect(problems('postgresql', { copies: '1', storage: 20 }, before)).toEqual({});
  });

  it('asks for room on Dragonfly’s disk for two saves', () => {
    expect(problems('dragonfly', { size: 'large', storage: 20 })).toHaveProperty('storage');
    expect(problems('dragonfly', { size: 'large', storage: 32 })).toEqual({});
  });

  it('has helpers pick another main Redis only when there is another', () => {
    const spec = (copies: string) => written(service('redis'), { copies })[1].spec;
    expect(spec('3').sentinel.size).toBe(3);
    expect(spec('1')).not.toHaveProperty('sentinel');
  });

  it('asks PostgreSQL to wait for a second copy only when there is one', () => {
    const spec = (copies: string) => written(service('postgresql'), { copies })[0].spec;
    expect(spec('3').postgresql.synchronous.number).toBe(1);
    expect(spec('1').postgresql).not.toHaveProperty('synchronous');
    expect(spec('1').enablePDB).toBe(false);
  });
});
