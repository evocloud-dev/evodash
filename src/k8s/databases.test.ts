import { describe, expect, it, vi } from 'vitest';
import {
  Behind,
  bytesOf,
  databaseOf,
  databasesOf,
  formatBytes,
  NOTHING_BEHIND,
  postgresHealth,
  releaseOf,
} from './databases';

// Headlamp's resource classes do not load outside the app, see kyverno.test.ts.
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({
  makeCustomResourceClass: () => ({}),
}));

const NOW = Date.parse('2026-12-24T12:00:00Z');
const OLD = '2026-12-01T12:00:00Z';
const NEW = '2026-12-24T11:58:00Z';

const meta = (name: string, extra = {}) => ({
  name,
  namespace: 'shop',
  uid: `uid-${name}`,
  creationTimestamp: OLD,
  ...extra,
});

const owned = (kind: string, name: string) => [{ kind, name, uid: `uid-${name}` }];

const service = (name: string, port: number, extra = {}) => ({
  metadata: { name, namespace: 'shop' },
  spec: { ports: [{ port }] },
  ...extra,
});

const statefulSet = (kind: string, name: string, ready: number, image = 'x:1.0') => ({
  metadata: { name, namespace: 'shop', ownerReferences: owned(kind, name) },
  spec: { replicas: 3, template: { spec: { containers: [{ image }] } } },
  status: { readyReplicas: ready },
});

const behind = (some: Partial<Behind>): Behind => ({
  ...NOTHING_BEHIND,
  statefulSets: [],
  services: [],
  ...some,
});

/** As EvoCloud's cnpg-cluster template writes it. */
const pg = (status = {}, spec = {}, extra = {}) => ({
  kind: 'Cluster',
  metadata: meta('orders', extra),
  spec: { instances: 3, storage: { size: '20Gi' }, imageCatalogRef: { major: 18 }, ...spec },
  status: { phase: 'Cluster in healthy state', readyInstances: 3, ...status },
});

const PG_SERVICES = [service('orders-rw', 5432), service('orders-ro', 5432)];

describe('values', () => {
  it('reads and writes sizes', () => {
    expect(bytesOf('20Gi')).toBe(20 * 2 ** 30);
    expect(bytesOf('500M')).toBe(5e8);
    expect(bytesOf(1024)).toBe(1024);
    expect(bytesOf('plenty')).toBeNull();
    expect(bytesOf(undefined)).toBeNull();
    expect(formatBytes(60 * 2 ** 30)).toBe('60Gi');
    expect(formatBytes(1.5 * 2 ** 40)).toBe('1.5Ti');
  });

  it('reads the release out of an image', () => {
    expect(releaseOf('ghcr.io/cloudnative-pg/postgresql:18.1-system-trixie')).toBe('18.1');
    expect(releaseOf('quay.io/opstree/redis:v7.0.15')).toBe('7.0.15');
    expect(releaseOf('localhost:5000/redis')).toBeNull();
    expect(releaseOf('redis:latest')).toBeNull();
    expect(releaseOf('redis:8.2.1@sha256:abc123')).toBe('8.2.1');
    expect(releaseOf(undefined)).toBeNull();
  });
});

describe('PostgreSQL', () => {
  it('describes a healthy cluster', () => {
    const db = databaseOf('postgres', pg(), behind({ services: PG_SERVICES }), NOW);
    expect(db).toMatchObject({
      engine: 'PostgreSQL',
      version: '18',
      ready: 3,
      copies: 3,
      secret: 'orders-app',
      storage: { label: '60Gi', detail: '20Gi × 3' },
    });
    expect(db.health.state).toBe('ready');
    expect(db.addresses.map(a => a.address)).toEqual([
      'orders-rw.shop.svc:5432',
      'orders-ro.shop.svc:5432',
    ]);
  });

  it('offers no read-only address with a single copy, as it leads nowhere', () => {
    const one = pg({ readyInstances: 1 }, { instances: 1 });
    const db = databaseOf('postgres', one, behind({ services: PG_SERVICES }), NOW);
    expect(db.addresses.map(a => a.use)).toEqual(['Read and write']);
  });

  it('leaves out an address whose Service was switched off', () => {
    const db = databaseOf('postgres', pg(), behind({ services: [PG_SERVICES[0]] }), NOW);
    expect(db.addresses).toHaveLength(1);
  });

  it('shows the usual addresses when Services may not be read', () => {
    expect(databaseOf('postgres', pg(), NOTHING_BEHIND, NOW).addresses).toHaveLength(2);
  });

  it('adds its own poolers only', () => {
    const pooler = (name: string, cluster: string) => ({
      metadata: { name, namespace: 'shop' },
      spec: { cluster: { name: cluster }, type: 'rw' },
    });
    const db = databaseOf(
      'postgres',
      pg(),
      behind({
        services: [...PG_SERVICES, service('pool', 5432), service('other', 5432)],
        poolers: [pooler('pool', 'orders'), pooler('other', 'billing')],
      }),
      NOW
    );
    expect(db.addresses.map(a => a.use)).toContain('Pooled, read and write');
    expect(db.addresses).toHaveLength(3);
  });

  it('counts the write-ahead log disk', () => {
    const db = databaseOf('postgres', pg({}, { walStorage: { size: '5Gi' } }), behind({}), NOW);
    expect(db.storage?.label).toBe('75Gi');
  });

  it('tells passing phases from stuck ones', () => {
    expect(postgresHealth('Failing over').state).toBe('reconciling');
    expect(postgresHealth('Creating a new replica').state).toBe('reconciling');
    expect(postgresHealth('Cluster is unrecoverable and needs manual intervention').state).toBe(
      'failed'
    );
    expect(postgresHealth('Cluster has incomplete or invalid image catalog').state).toBe('failed');
    expect(postgresHealth(undefined).state).toBe('unknown');
  });

  it('does not call a cluster running while copies are missing', () => {
    const health = databaseOf('postgres', pg({ readyInstances: 2 }), behind({}), NOW).health;
    expect(health).toMatchObject({ state: 'reconciling', label: 'Degraded' });
  });
});

describe('Kafka', () => {
  const kafka = (conditions: object[], listeners: object[] = []) => ({
    kind: 'Kafka',
    metadata: meta('events'),
    spec: { kafka: { version: '4.3.2' } },
    status: { conditions, listeners },
  });
  const labels = { 'strimzi.io/cluster': 'events' };
  const pools = [
    {
      metadata: { name: 'brokers', namespace: 'shop', labels },
      spec: {
        replicas: 3,
        storage: { type: 'jbod', volumes: [{ type: 'persistent-claim', size: '100Gi' }] },
      },
    },
    {
      metadata: { name: 'controllers', namespace: 'shop', labels },
      spec: { replicas: 3, storage: { type: 'persistent-claim', size: '10Gi' } },
    },
    {
      metadata: { name: 'elsewhere', namespace: 'other', labels },
      spec: { replicas: 9, storage: { type: 'ephemeral' } },
    },
  ];

  it('adds up its node pools and passes on its listeners', () => {
    const db = databaseOf(
      'kafka',
      kafka(
        [{ type: 'Ready', status: 'True' }],
        [
          { name: 'plain', bootstrapServers: 'events-kafka-bootstrap.shop.svc:9092' },
          { name: 'public', bootstrapServers: '203.0.113.7:9094' },
        ]
      ),
      behind({
        nodePools: pools,
        podSets: [{ metadata: { namespace: 'shop', labels }, status: { readyPods: 6 } }],
      }),
      NOW
    );
    expect(db).toMatchObject({ version: '4.3.2', ready: 6, copies: 6 });
    expect(db.storage).toMatchObject({ label: '330Gi', detail: '100Gi × 3 + 10Gi × 3' });
    expect(db.addresses.map(a => a.outside)).toEqual([false, true]);
    expect(db.health.state).toBe('ready');
  });

  it('tells starting from failing', () => {
    const state = (reason: string) =>
      databaseOf('kafka', kafka([{ type: 'NotReady', status: 'True', reason }]), behind({}), NOW)
        .health.state;
    expect(state('Creating')).toBe('reconciling');
    expect(state('InvalidResourceException')).toBe('failed');
  });
});

describe('Redis, which reports nothing about itself', () => {
  const redis = (created = OLD) => ({
    kind: 'RedisReplication',
    metadata: meta('cache', { creationTimestamp: created }),
    spec: { clusterSize: 3, kubernetesConfig: { image: 'quay.io/opstree/redis:v7.0.15' } },
  });
  const read = (item: object, ready: number | null) =>
    databaseOf(
      'redisReplication',
      item,
      behind({
        statefulSets: ready === null ? [] : [statefulSet('RedisReplication', 'cache', ready)],
        services: [service('cache-master', 6379), service('cache-replica', 6379)],
      }),
      NOW
    );

  it('is judged by its copies', () => {
    expect(read(redis(), 3)).toMatchObject({ version: '7.0.15', ready: 3, copies: 3 });
    expect(read(redis(), 3).health.state).toBe('ready');
    expect(read(redis(), 1).health.label).toBe('Degraded');
    expect(read(redis(), 0).health.label).toBe('Down');
    expect(read(redis(), null).health.label).toBe('Down');
  });

  it('is starting, not down, in its first minutes', () => {
    expect(read(redis(NEW), 0).health.label).toBe('Starting');
  });

  it('claims nothing when its copies cannot be read', () => {
    expect(databaseOf('redisReplication', redis(), NOTHING_BEHIND, NOW).health.state).toBe(
      'unknown'
    );
  });

  it('says when nothing is kept on disk', () => {
    expect(read(redis(), 3).storage).toMatchObject({ bytes: 0, label: 'none' });
  });
});

describe('RabbitMQ', () => {
  const rabbit = (conditions: object[], created = OLD) => ({
    kind: 'RabbitmqCluster',
    metadata: meta('queue', { creationTimestamp: created }),
    spec: { replicas: 3, image: 'rabbitmq:4.1.3-management', persistence: { storage: '10Gi' } },
    status: { conditions, defaultUser: { secretReference: { name: 'queue-default-user' } } },
  });
  const read = (item: object) => databaseOf('rabbitmq', item, behind({}), NOW);
  const at = (type: string, status: string) => ({ type, status });

  it('reads its conditions', () => {
    expect(read(rabbit([at('AllReplicasReady', 'True')]))).toMatchObject({
      version: '4.1.3',
      secret: 'queue-default-user',
      health: { state: 'ready' },
    });
    const some = [at('AllReplicasReady', 'False'), at('ClusterAvailable', 'True')];
    expect(read(rabbit(some)).health.label).toBe('Degraded');
    const none = [at('AllReplicasReady', 'False'), at('ClusterAvailable', 'False')];
    expect(read(rabbit(none)).health.label).toBe('Down');
    expect(read(rabbit(none, NEW)).health.label).toBe('Starting');
    expect(read(rabbit([])).health.state).toBe('unknown');
  });
});

describe('ClickHouse', () => {
  const clickhouse = (spec = {}) => ({
    kind: 'ClickHouseInstallation',
    metadata: meta('stats'),
    spec: {
      configuration: { clusters: [{ layout: { shardsCount: 1, replicasCount: 3 } }] },
      templates: {
        podTemplates: [
          { spec: { containers: [{ name: 'clickhouse', image: 'clickhouse-server:25.8.2' }] } },
        ],
        volumeClaimTemplates: [
          { name: 'logs', spec: { resources: { requests: { storage: '1Gi' } } } },
          { name: 'data', spec: { resources: { requests: { storage: '50Gi' } } } },
        ],
      },
      defaults: { templates: { dataVolumeClaimTemplate: 'data' } },
      ...spec,
    },
    status: { status: 'Completed', endpoint: 'clickhouse-stats.shop.svc.cluster.local' },
  });
  const read = (item: object, ready: number) =>
    databaseOf(
      'clickhouse',
      item,
      behind({
        statefulSets: [statefulSet('ClickHouseInstallation', 'stats', ready)],
        services: [service('clickhouse-stats', 8123)],
      }),
      NOW
    );

  it('describes a healthy one, by its data disk', () => {
    const db = read(clickhouse(), 3);
    expect(db).toMatchObject({ version: '25.8.2', copies: 3, storage: { label: '150Gi' } });
    expect(db.health.state).toBe('ready');
  });

  it('is not running just because the operator says Completed', () => {
    expect(read(clickhouse(), 0).health).toMatchObject({ state: 'failed', label: 'Down' });
  });

  it('is stopped, not down, when switched off', () => {
    expect(read(clickhouse({ stop: 'yes' }), 0).health.label).toBe('Stopped');
  });
});

describe('the others', () => {
  it('reads OpenSearch, whose yellow is not fine', () => {
    const search = (health: string, phase = 'RUNNING') =>
      databaseOf(
        'opensearch',
        {
          kind: 'OpenSearchCluster',
          metadata: meta('logs'),
          spec: {
            general: { version: '3.3.0', serviceName: 'logs' },
            nodePools: [{ replicas: 3, diskSize: '50Gi' }],
          },
          status: { phase, health, availableNodes: 3 },
        },
        behind({ services: [service('logs', 9200)] }),
        NOW
      );
    expect(search('green')).toMatchObject({ version: '3.3.0', storage: { label: '150Gi' } });
    expect(search('green').health.state).toBe('ready');
    expect(search('yellow').health.label).toBe('Degraded');
    expect(search('red').health.state).toBe('failed');
    expect(search('unknown', 'PENDING').health.label).toBe('Starting');
  });

  it('takes the version from what runs when the resource names none', () => {
    const db = databaseOf(
      'dragonfly',
      {
        kind: 'Dragonfly',
        metadata: meta('fast'),
        spec: { replicas: 3 },
        status: { phase: 'Ready' },
      },
      behind({ statefulSets: [statefulSet('Dragonfly', 'fast', 3, 'dragonfly:v1.34.1')] }),
      NOW
    );
    expect(db).toMatchObject({ version: '1.34.1', ready: 3, health: { state: 'ready' } });
  });

  it('reads OceanBase, which says no more than its own word', () => {
    const db = databaseOf(
      'oceanbase',
      {
        kind: 'OBCluster',
        metadata: meta('ocean'),
        spec: {
          topology: [{ replica: 1 }, { replica: 1 }, { replica: 1 }],
          userSecrets: { root: 'root-password' },
          observer: {
            image: 'oceanbase/oceanbase-cloud-native:4.3.5.3-103000',
            storage: { dataStorage: { size: '50Gi' }, logStorage: { size: '20Gi' } },
          },
        },
        status: { status: 'running' },
      },
      behind({}),
      NOW
    );
    expect(db).toMatchObject({ version: '4.3.5.3', ready: null, copies: 3, addresses: [] });
    expect(db.storage?.label).toBe('210Gi');
    expect(db.health.state).toBe('ready');
  });

  it('gives the address of a load balancer it owns', () => {
    const lb = {
      metadata: {
        name: 'orders-lb',
        namespace: 'shop',
        ownerReferences: owned('Cluster', 'orders'),
      },
      spec: { type: 'LoadBalancer', ports: [{ port: 5432 }] },
      status: { loadBalancer: { ingress: [{ ip: '203.0.113.9' }] } },
    };
    const db = databaseOf('postgres', pg(), behind({ services: [...PG_SERVICES, lb] }), NOW);
    expect(db.addresses[2]).toMatchObject({ address: '203.0.113.9:5432', outside: true });
  });
});

describe('the whole list', () => {
  it('shows DocumentDB once, not again as the PostgreSQL under it', () => {
    const docs = {
      kind: 'DocumentDB',
      metadata: meta('docs'),
      spec: { nodeCount: 1, instancesPerNode: 3, resource: { storage: { pvcSize: '10Gi' } } },
      status: { status: 'Cluster in healthy state', documentDBImage: 'documentdb:1.0.1' },
    };
    const under = pg({ readyInstances: 2 }, {}, { ownerReferences: owned('DocumentDB', 'docs') });
    const found = databasesOf({ documentdb: [docs], postgres: [under] }, behind({}), NOW);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ engine: 'DocumentDB', ready: 2, copies: 3 });
    expect(found[0].health.label).toBe('Degraded');
  });

  it('shows an OpenSearch cluster copied to its new API group once', () => {
    const cluster = (uid: string) => ({
      kind: 'OpenSearchCluster',
      metadata: meta('logs', { uid }),
      spec: { nodePools: [] },
    });
    const found = databasesOf(
      { opensearch: [cluster('new')], opensearchOld: [cluster('old')] },
      behind({}),
      NOW
    );
    expect(found.map(d => d.crd)).toEqual(['opensearchclusters.opensearch.org']);
  });

  it('survives resources with nothing filled in yet', () => {
    const bare = { metadata: meta('bare') };
    const lists = Object.fromEntries(
      [
        'postgres',
        'kafka',
        'redis',
        'redisReplication',
        'redisCluster',
        'rabbitmq',
        'clickhouse',
        'opensearch',
        'dragonfly',
        'documentdb',
        'oceanbase',
      ].map(k => [k, [bare]])
    );
    const found = databasesOf(lists, behind({}), NOW);
    expect(found.length).toBeGreaterThan(9);
    expect(found.filter(d => d.health.state === 'ready')).toEqual([]);
  });

  it('unwraps the objects Headlamp hands over', () => {
    const found = databasesOf({ postgres: [{ jsonData: pg() }] }, behind({}), NOW);
    expect(found[0].name).toBe('orders');
  });
});
