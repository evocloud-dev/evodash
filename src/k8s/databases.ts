/**
 * The databases on the cluster, whichever operator runs them.
 *
 * Every operator describes its database in its own words: CloudNativePG writes
 * "Cluster in healthy state", RabbitMQ sets an `AllReplicasReady` condition,
 * Redis says nothing at all. This file turns each into one {@link Database}, so
 * the page never has to know which engine it is drawing.
 *
 * Three things are read beside the database itself, because operators leave
 * them out or get ahead of the truth:
 *
 * - the StatefulSets it owns (StrimziPodSets for Kafka), for how many copies
 *   are up. Redis, RabbitMQ and Dragonfly do not report it, and ClickHouse says
 *   "Completed" once it has written its objects, whether or not they start;
 * - the Services in its namespace, so an address is only shown when it exists;
 * - for Kafka its node pools, which hold the copies and the disks.
 *
 * Nothing here reads a Secret. Where the login is kept is shown by name only.
 *
 * Support pieces are left out on purpose: Redis Sentinel and ClickHouse Keeper
 * keep a database running but are not one anybody connects to for data.
 */
import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/lib/k8s/crd';
import { conditionsOf, findCondition, KubeCondition, Readiness } from './conditions';

function kind(group: string, versions: string[], name: string, plural: string) {
  return makeCustomResourceClass({
    apiInfo: versions.map(version => ({ group, version })),
    kind: name,
    pluralName: plural,
    singularName: name.toLowerCase(),
    isNamespaced: true,
  });
}

/** The kinds that are databases. The key is how the rest of this file names them. */
export const DATABASE_KINDS = {
  postgres: kind('postgresql.cnpg.io', ['v1'], 'Cluster', 'clusters'),
  kafka: kind('kafka.strimzi.io', ['v1', 'v1beta2'], 'Kafka', 'kafkas'),
  redis: kind('redis.redis.opstreelabs.in', ['v1beta2'], 'Redis', 'redis'),
  redisReplication: kind(
    'redis.redis.opstreelabs.in',
    ['v1beta2'],
    'RedisReplication',
    'redisreplications'
  ),
  redisCluster: kind('redis.redis.opstreelabs.in', ['v1beta2'], 'RedisCluster', 'redisclusters'),
  rabbitmq: kind('rabbitmq.com', ['v1beta1'], 'RabbitmqCluster', 'rabbitmqclusters'),
  clickhouse: kind(
    'clickhouse.altinity.com',
    ['v1'],
    'ClickHouseInstallation',
    'clickhouseinstallations'
  ),
  // The operator moved from opster.io to opensearch.org in its version 3 and
  // serves both, copying the old objects over. See the de-duplication below.
  opensearch: kind('opensearch.org', ['v1'], 'OpenSearchCluster', 'opensearchclusters'),
  opensearchOld: kind('opensearch.opster.io', ['v1'], 'OpenSearchCluster', 'opensearchclusters'),
  dragonfly: kind('dragonflydb.io', ['v1alpha1'], 'Dragonfly', 'dragonflies'),
  documentdb: kind('documentdb.io', ['v1', 'preview'], 'DocumentDB', 'dbs'),
  oceanbase: kind('oceanbase.oceanbase.com', ['v1alpha1'], 'OBCluster', 'obclusters'),
};

/** Read to complete the picture, not listed. */
export const SUPPORT_KINDS = {
  poolers: kind('postgresql.cnpg.io', ['v1'], 'Pooler', 'poolers'),
  nodePools: kind('kafka.strimzi.io', ['v1', 'v1beta2'], 'KafkaNodePool', 'kafkanodepools'),
  podSets: kind('core.strimzi.io', ['v1', 'v1beta2'], 'StrimziPodSet', 'strimzipodsets'),
};

export type DatabaseKind = keyof typeof DATABASE_KINDS;

/** What stands behind the databases. `null` where the list could not be read. */
export interface Behind {
  statefulSets: any[] | null;
  services: any[] | null;
  poolers: any[];
  nodePools: any[];
  podSets: any[];
}

export interface Address {
  /** What it is for: "Read and write", "Read only". */
  use: string;
  /** `orders-rw.shop.svc:5432`, ready to paste. */
  address: string;
  /** Reachable from outside the cluster, not only from a pod in it. */
  outside: boolean;
}

export interface Storage {
  /** All copies together, in bytes. 0 when nothing is kept on disk. */
  bytes: number;
  /** "60Gi", or "none" when nothing is kept on disk. */
  label: string;
  /** How the total is made up: "20Gi × 3". */
  detail: string;
}

export interface Database {
  key: string;
  name: string;
  ns: string;
  /** "PostgreSQL", "Redis": the engine as people say it. */
  engine: string;
  /** Said beside the engine when it comes in several shapes: "cluster". */
  shape: string | null;
  kind: string;
  /** The definition's full name, for the link to Headlamp's own page. */
  crd: string;
  version: string | null;
  health: Readiness;
  /** Copies that are up. Null when nothing on the cluster says. */
  ready: number | null;
  /** Copies asked for. */
  copies: number | null;
  storage: Storage | null;
  addresses: Address[];
  /** Name of the Secret holding the login. Never its contents. */
  secret: string | null;
  conditions: KubeCondition[];
  created: string | null;
  /** The object itself, as the cluster has it. */
  record: any;
}

/* ----------------------------------------------------------------- values */

const UNITS: Record<string, number> = {
  '': 1,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  Ki: 2 ** 10,
  Mi: 2 ** 20,
  Gi: 2 ** 30,
  Ti: 2 ** 40,
  Pi: 2 ** 50,
};

/** A Kubernetes quantity in bytes: `20Gi`, `500M`, `1073741824`. */
export function bytesOf(quantity: unknown): number | null {
  const m = /^(\d+(?:\.\d+)?)([kKMGTP]i?)?$/.exec(String(quantity ?? '').trim());
  const unit = m ? UNITS[m[2] ?? ''] : undefined;
  return m && unit ? parseFloat(m[1]) * unit : null;
}

export function formatBytes(bytes: number): string {
  for (const unit of ['Pi', 'Ti', 'Gi', 'Mi', 'Ki']) {
    if (bytes >= UNITS[unit]) {
      return `${Math.round((bytes / UNITS[unit]) * 10) / 10}${unit}`;
    }
  }
  return `${bytes}`;
}

/** Disks of a size, and how many of them there are. */
type Disks = [size: unknown, count: number];

/** Null when a disk is asked for whose size cannot be read: better blank than too small. */
function storageOf(disks: Disks[]): Storage | null {
  const real = disks.filter(([size, n]) => n > 0 && bytesOf(size) !== 0);
  if (real.length === 0) {
    return { bytes: 0, label: 'none', detail: 'Nothing is kept on disk' };
  }
  let bytes = 0;
  for (const [size, n] of real) {
    const each = bytesOf(size);
    if (each === null) {
      return null;
    }
    bytes += each * n;
  }
  return {
    bytes,
    label: formatBytes(bytes),
    detail: real.map(([size, n]) => `${size} × ${n}`).join(' + '),
  };
}

/** The release in an image's tag: `postgresql:18.1-system-trixie` is 18.1. */
export function releaseOf(image: unknown): string | null {
  const m = /:v?(\d+(?:\.\d+)*)[^/:]*$/.exec(String(image ?? '').split('@')[0]);
  return m ? m[1] : null;
}

function requested(claim: any): unknown {
  return claim?.spec?.resources?.requests?.storage;
}

const json = (item: any) => item?.jsonData ?? item;
const count = (n: unknown): number | null => (typeof n === 'number' ? n : null);
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

function owns(owner: any, item: any): boolean {
  return (item?.metadata?.ownerReferences ?? []).some(
    (o: any) =>
      o.uid === owner.metadata?.uid ||
      // An object restored from a backup can be left with its owner's old uid.
      (o.kind === owner.kind &&
        o.name === owner.metadata?.name &&
        item.metadata?.namespace === owner.metadata?.namespace)
  );
}

/* ----------------------------------------------------------------- health */

const ready = (message?: string): Readiness => ({ state: 'ready', label: 'Running', message });
const failed = (label: string, message?: string): Readiness => ({
  state: 'failed',
  label,
  message,
});
const busy = (label: string, message?: string): Readiness => ({
  state: 'reconciling',
  label,
  message,
});
const stopped = (message: string): Readiness => ({ state: 'suspended', label: 'Stopped', message });
const unknown = (message: string): Readiness => ({ state: 'unknown', label: 'Unknown', message });

const SILENT = 'The operator has not reported on this database yet.';

/** How long a new database may have nothing running before that is a problem. */
const START_UP_MS = 10 * 60 * 1000;

/** Nothing is up: still starting when it is new, down when it is not. */
function notUp(db: any, now: number, message: string): Readiness {
  const created = Date.parse(db.metadata?.creationTimestamp ?? '');
  return now - created < START_UP_MS ? busy('Starting', message) : failed('Down', message);
}

/** CloudNativePG's phases that wait for a person. Every other one passes by itself. */
const PG_STUCK =
  /unrecoverable|unknown plugin|interacting with plugins|image catalog|missing architecture|unable to create|invalid cluster|waiting for user/i;

export function postgresHealth(phase: string | undefined, reason?: string): Readiness {
  if (!phase) {
    return unknown(SILENT);
  }
  const message = reason ? `${phase}: ${reason}` : phase;
  if (/healthy state/i.test(phase)) {
    return ready(phase);
  }
  return PG_STUCK.test(phase) ? failed('Failed', message) : busy('In progress', message);
}

function kafkaHealth(db: any): Readiness {
  const paused = findCondition(db, 'ReconciliationPaused');
  if (paused?.status === 'True') {
    return {
      state: 'suspended',
      label: 'Paused',
      message: 'The operator is told to leave this cluster alone.',
    };
  }
  if (findCondition(db, 'Ready')?.status === 'True') {
    return ready();
  }
  // Strimzi writes a condition of its own for the opposite of Ready.
  const not = findCondition(db, 'NotReady');
  if (not?.status === 'True') {
    return not.reason === 'Creating'
      ? busy('Starting', not.message)
      : failed('Failed', not.message ?? not.reason);
  }
  return unknown(SILENT);
}

function rabbitHealth(db: any, now: number): Readiness {
  const reconciled = findCondition(db, 'ReconcileSuccess');
  if (reconciled?.status === 'False') {
    return failed('Failed', reconciled.message ?? reconciled.reason);
  }
  const all = findCondition(db, 'AllReplicasReady');
  if (all?.status === 'True') {
    return ready();
  }
  if (all?.status !== 'False') {
    return unknown(SILENT);
  }
  return findCondition(db, 'ClusterAvailable')?.status === 'True'
    ? busy('Degraded', all.message)
    : notUp(db, now, all.message ?? 'No copy is ready.');
}

function opensearchHealth(phase?: string, health?: string): Readiness {
  if (health === 'red') {
    return failed('Failed', 'Some data cannot be reached (health is red).');
  }
  if (phase === 'UPGRADING') {
    return busy('Upgrading');
  }
  if (phase === 'PENDING') {
    return busy('Starting');
  }
  if (health === 'yellow') {
    return busy('Degraded', 'Some copies of the data are missing (health is yellow).');
  }
  return phase === 'RUNNING' ? ready() : unknown(SILENT);
}

/** An operator's one status word, against the words that mean done and broken. */
function wordHealth(word: string | undefined, done: RegExp, broken: RegExp, message?: string) {
  if (!word) {
    return unknown(SILENT);
  }
  if (done.test(word)) {
    return ready(message);
  }
  return broken.test(word)
    ? failed('Failed', message ?? word)
    : busy('In progress', message ?? word);
}

/**
 * The operator's word, held against what is really up.
 *
 * Only ever makes a claim of "running" worse. An operator that already reports
 * trouble knows more about it than a count does.
 */
function checked(
  db: any,
  said: Readiness,
  up: number | null,
  wanted: number | null,
  now: number
): Readiness {
  if (said.state !== 'ready' || up === null || !wanted || up >= wanted) {
    return said;
  }
  return up === 0
    ? notUp(db, now, 'No copy is ready.')
    : busy('Degraded', `${up} of ${wanted} copies are ready.`);
}

/* ---------------------------------------------------------------- engines */

/** An address the operator is known to create: the Service and the port in it. */
type Expected = [use: string, service: string, port: number];

interface Engine {
  engine: string;
  shape?: string;
  crd: string;
  version: (string | null | undefined)[];
  health: Readiness;
  /** Left out when the operator does not say; the StatefulSets are counted instead. */
  ready?: number | null;
  copies: number | null;
  storage: Storage | null;
  expected: Expected[];
  /** Addresses the operator reports whole. These are not looked up as Services. */
  reported?: Address[];
  secret?: string | null;
}

type Reader = (db: any, behind: Behind, now: number) => Engine;

const CNPG = 'clusters.postgresql.cnpg.io';
const OPSTREE = 'redis.redis.opstreelabs.in';

const postgres: Reader = (db, behind) => {
  const { spec = {}, status = {}, metadata } = db;
  const name = metadata.name;
  const copies = count(spec.instances) ?? 1;
  const hibernating = findCondition(db, 'cnpg.io/hibernation')?.status === 'True';
  const disks: Disks[] = [[spec.storage?.size, copies]];
  if (spec.walStorage) {
    disks.push([spec.walStorage.size, copies]);
  }
  const expected: Expected[] = [
    // A replica of a cluster elsewhere takes no writes, whatever its Service is called.
    [
      spec.replica?.enabled ? 'Main copy, read only' : 'Read and write',
      status.writeService ?? `${name}-rw`,
      5432,
    ],
  ];
  // With one copy this Service exists but leads nowhere: it skips the main copy.
  if (copies > 1) {
    expected.push(['Read only', `${name}-ro`, 5432]);
  }
  for (const pooler of behind.poolers) {
    if (pooler.spec?.cluster?.name === name && pooler.metadata?.namespace === metadata.namespace) {
      const what = pooler.spec.type === 'ro' ? 'read only' : 'read and write';
      expected.push([`Pooled, ${what}`, pooler.metadata.name, 5432]);
    }
  }
  const major = status.pgDataImageInfo?.majorVersion ?? spec.imageCatalogRef?.major;
  return {
    engine: 'PostgreSQL',
    crd: CNPG,
    version: [releaseOf(status.image ?? spec.imageName), major && String(major)],
    health: hibernating
      ? stopped('Put to sleep. Its data is kept.')
      : postgresHealth(status.phase, status.phaseReason),
    ready: status.phase ? count(status.readyInstances) ?? 0 : null,
    copies,
    storage: storageOf(disks),
    expected,
    // The operator makes this one unless the cluster was started from a copy or
    // told to use another.
    secret:
      spec.bootstrap?.initdb?.secret?.name ??
      (spec.bootstrap?.recovery || spec.bootstrap?.pg_basebackup ? null : `${name}-app`),
  };
};

const kafka: Reader = (db, behind) => {
  const { spec = {}, status = {}, metadata } = db;
  const mine = (item: any) =>
    item.metadata?.namespace === metadata.namespace &&
    item.metadata?.labels?.['strimzi.io/cluster'] === metadata.name;

  const pools = behind.nodePools.filter(mine);
  const disks: Disks[] = pools.flatMap(pool => {
    const storage = pool.spec?.storage ?? {};
    const volumes: any[] = storage.type === 'jbod' ? storage.volumes ?? [] : [storage];
    return volumes
      .filter(v => v.type === 'persistent-claim')
      .map((v): Disks => [v.size, pool.spec?.replicas ?? 0]);
  });
  const podSets = behind.podSets.filter(mine);

  return {
    engine: 'Kafka',
    crd: 'kafkas.kafka.strimzi.io',
    version: [status.kafkaVersion, spec.kafka?.version],
    health: kafkaHealth(db),
    ready: podSets.length ? sum(podSets.map(s => s.status?.readyPods ?? 0)) : null,
    copies: pools.length ? sum(pools.map(p => p.spec?.replicas ?? 0)) : null,
    storage: pools.length ? storageOf(disks) : null,
    expected: [],
    reported: (status.listeners ?? [])
      .filter((l: any) => l.bootstrapServers)
      .map((l: any) => ({
        use: `Listener “${l.name}”`,
        address: l.bootstrapServers,
        outside: !/\.svc(\.|:)/.test(l.bootstrapServers),
      })),
  };
};

/** Redis as the opstree operator runs it. It reports no version, count or health for two of three. */
function redisLike(shape: string, crd: string, db: any, copies: number): Engine {
  const { spec = {} } = db;
  const claim = spec.storage?.volumeClaimTemplate;
  return {
    engine: 'Redis',
    shape,
    crd: `${crd}.${OPSTREE}`,
    version: [releaseOf(spec.kubernetesConfig?.image)],
    // Judged on its copies alone, by `checked`.
    health: ready(),
    copies,
    storage: storageOf(claim ? [[requested(claim), copies]] : []),
    expected: [],
    secret: spec.kubernetesConfig?.redisSecret?.name ?? null,
  };
}

const redis: Reader = db => ({
  ...redisLike('standalone', 'redis', db, 1),
  expected: [['Read and write', db.metadata.name, 6379]],
});

const redisReplication: Reader = db => ({
  ...redisLike('replication', 'redisreplications', db, count(db.spec?.clusterSize) ?? 1),
  expected: [
    ['Read and write', `${db.metadata.name}-master`, 6379],
    ['Read only', `${db.metadata.name}-replica`, 6379],
  ],
});

const redisCluster: Reader = (db, _behind, now) => {
  const { spec = {}, status = {}, metadata } = db;
  const size = count(spec.clusterSize) ?? 0;
  const copies =
    (count(spec.redisLeader?.replicas) ?? size) + (count(spec.redisFollower?.replicas) ?? size);
  const leaders = count(status.readyLeaderReplicas);
  const up = leaders === null ? undefined : leaders + (count(status.readyFollowerReplicas) ?? 0);
  return {
    ...redisLike('cluster', 'redisclusters', db, copies),
    health: status.state
      ? wordHealth(status.state, /^ready$/i, /^failed$/i, status.reason)
      : notUp(db, now, SILENT),
    ready: up,
    // Any leader will do: a cluster client asks it for the rest.
    expected: [['Cluster clients', `${metadata.name}-leader`, count(spec.port) ?? 6379]],
  };
};

const rabbitmq: Reader = (db, _behind, now) => {
  const { spec = {}, status = {}, metadata } = db;
  const copies = count(spec.replicas) ?? 1;
  const tlsOnly = spec.tls?.disableNonTLSListeners === true;
  return {
    engine: 'RabbitMQ',
    crd: 'rabbitmqclusters.rabbitmq.com',
    version: [releaseOf(spec.image)],
    health: rabbitHealth(db, now),
    copies,
    storage: storageOf([[spec.persistence?.storage ?? '10Gi', copies]]),
    expected: [
      [tlsOnly ? 'Messages (AMQP, TLS)' : 'Messages (AMQP)', metadata.name, tlsOnly ? 5671 : 5672],
      ['Management page', metadata.name, tlsOnly ? 15671 : 15672],
    ],
    secret: status.defaultUser?.secretReference?.name ?? null,
  };
};

const clickhouse: Reader = db => {
  const { spec = {}, status = {}, metadata } = db;
  const clusters: any[] = spec.configuration?.clusters ?? [];
  const laidOut = sum(
    clusters.map(c => (c.layout?.shardsCount ?? 1) * (c.layout?.replicasCount ?? 1))
  );
  const copies = count(status.hosts) ?? (laidOut || 1);

  const claims: any[] = spec.templates?.volumeClaimTemplates ?? [];
  const dataClaim =
    spec.defaults?.templates?.dataVolumeClaimTemplate ??
    spec.defaults?.templates?.volumeClaimTemplate ??
    clusters[0]?.templates?.dataVolumeClaimTemplate;
  const claim = claims.find(c => c.name === dataClaim) ?? claims[0];

  const containers: any[] = (spec.templates?.podTemplates ?? []).flatMap(
    (t: any) => t.spec?.containers ?? []
  );
  const server = containers.find(c => c.name === 'clickhouse') ?? containers[0];
  // The endpoint is a full host name; its first part is the Service.
  const service = String(status.endpoint || `clickhouse-${metadata.name}`).split('.')[0];

  return {
    engine: 'ClickHouse',
    crd: 'clickhouseinstallations.clickhouse.altinity.com',
    version: [releaseOf(server?.image)],
    health: /^(yes|true|1|on|enabled?)$/i.test(String(spec.stop ?? ''))
      ? stopped('Switched off with spec.stop. Its data is kept.')
      : wordHealth(status.status, /^completed$/i, /^aborted$/i, status.error || undefined),
    copies,
    storage: storageOf(claim ? [[requested(claim), copies]] : []),
    expected: [
      ['Native clients', service, 9000],
      ['HTTP', service, 8123],
    ],
  };
};

function opensearchOf(group: string): Reader {
  return db => {
    const { spec = {}, status = {}, metadata } = db;
    const pools: any[] = spec.nodePools ?? [];
    const expected: Expected[] = [
      ['API (HTTPS)', spec.general?.serviceName ?? metadata.name, spec.general?.httpPort ?? 9200],
    ];
    if (spec.dashboards?.enable) {
      expected.push(['Dashboards page', `${metadata.name}-dashboards`, 5601]);
    }
    return {
      engine: 'OpenSearch',
      crd: `opensearchclusters.${group}`,
      version: [status.version, spec.general?.version],
      health: opensearchHealth(status.phase, status.health),
      ready: count(status.availableNodes) ?? undefined,
      copies: sum(pools.map(p => p.replicas ?? 0)),
      storage: storageOf(
        pools
          .filter(p => !p.persistence?.emptyDir && !p.persistence?.hostPath)
          // The operator's own default when a pool names no size.
          .map((p): Disks => [p.diskSize || '30Gi', p.replicas ?? 0])
      ),
      expected,
      secret:
        spec.security?.config?.adminCredentialsSecret?.name ?? `${metadata.name}-admin-password`,
    };
  };
}

const dragonfly: Reader = db => {
  const { spec = {}, status = {}, metadata } = db;
  const copies = count(spec.replicas) ?? 1;
  // Memory first: a disk is only there for snapshots, or when tiering is on.
  const claims = [spec.snapshot, spec.tiering]
    .map(s => s?.persistentVolumeClaimSpec)
    .filter(Boolean);
  return {
    engine: 'Dragonfly',
    crd: 'dragonflies.dragonflydb.io',
    version: [releaseOf(spec.image)],
    health: wordHealth(status.phase, /^ready$/i, /^$/),
    copies,
    storage: storageOf(claims.map((c): Disks => [requested({ spec: c }), copies])),
    expected: [['Read and write', spec.serviceSpec?.name ?? metadata.name, 6379]],
    secret: spec.authentication?.passwordFromSecret?.name ?? null,
  };
};

const documentdb: Reader = db => {
  const { spec = {}, status = {}, metadata } = db;
  const copies = (count(spec.nodeCount) ?? 1) * (count(spec.instancesPerNode) ?? 1);
  return {
    engine: 'DocumentDB',
    crd: 'dbs.documentdb.io',
    version: [releaseOf(status.documentDBImage), spec.documentDBVersion, status.schemaVersion],
    // It passes on the word of the PostgreSQL cluster underneath it.
    health: postgresHealth(status.status),
    copies,
    storage: storageOf([[spec.resource?.storage?.pvcSize, copies]]),
    expected: [['MongoDB clients', `documentdb-service-${metadata.name}`, 10260]],
    secret: spec.documentDbCredentialSecret || 'documentdb-credentials',
  };
};

const oceanbase: Reader = db => {
  const { spec = {}, status = {} } = db;
  const copies = sum((spec.topology ?? []).map((z: any) => z.replica ?? 0));
  const storage = spec.observer?.storage ?? {};
  return {
    engine: 'OceanBase',
    crd: 'obclusters.oceanbase.oceanbase.com',
    version: [releaseOf(status.image ?? spec.observer?.image)],
    health: wordHealth(status.status, /^running$/i, /^failed$/i),
    copies,
    storage: storageOf(
      [storage.dataStorage, storage.redoLogStorage, storage.logStorage]
        .filter(Boolean)
        .map((s): Disks => [s.size, copies])
    ),
    // Its operator makes no Service for the cluster as a whole.
    expected: [],
    secret: spec.userSecrets?.root ?? null,
  };
};

const READERS: Record<DatabaseKind, Reader> = {
  postgres,
  kafka,
  redis,
  redisReplication,
  redisCluster,
  rabbitmq,
  clickhouse,
  opensearch: opensearchOf('opensearch.org'),
  opensearchOld: opensearchOf('opensearch.opster.io'),
  dragonfly,
  documentdb,
  oceanbase,
};

/* -------------------------------------------------------------- addresses */

function addressesOf(db: any, found: Engine, services: any[] | null): Address[] {
  const ns = db.metadata?.namespace;
  const addresses: Address[] = [...(found.reported ?? [])];

  for (const [use, name, port] of found.expected) {
    const service = services?.find(s => s.metadata?.namespace === ns && s.metadata?.name === name);
    // Services that could not be read are given the benefit of the doubt.
    if (services && !service) {
      continue;
    }
    const ports: any[] = service?.spec?.ports ?? [];
    const open = ports.length === 0 || ports.some(p => p.port === port) ? port : ports[0].port;
    addresses.push({ use, address: `${name}.${ns}.svc:${open}`, outside: false });
  }

  for (const service of services ?? []) {
    if (service.spec?.type !== 'LoadBalancer' || !owns(db, service)) {
      continue;
    }
    for (const at of service.status?.loadBalancer?.ingress ?? []) {
      const address = `${at.ip ?? at.hostname}:${service.spec.ports?.[0]?.port}`;
      if (!addresses.some(a => a.address === address)) {
        addresses.push({
          use: `Load balancer ${service.metadata?.name}`,
          address,
          outside: true,
        });
      }
    }
  }
  return addresses;
}

/* -------------------------------------------------------------- databases */

/** The engine kinds' lists, as Headlamp hands them over. */
export type DatabaseLists = Partial<Record<DatabaseKind, any[] | null | undefined>>;

export const NOTHING_BEHIND: Behind = {
  statefulSets: null,
  services: null,
  poolers: [],
  nodePools: [],
  podSets: [],
};

export function databaseOf(
  which: DatabaseKind,
  item: any,
  behindRaw: Behind,
  now = Date.now()
): Database {
  const db = json(item);
  const behind: Behind = {
    statefulSets: behindRaw.statefulSets?.map(json) ?? null,
    services: behindRaw.services?.map(json) ?? null,
    poolers: behindRaw.poolers.map(json),
    nodePools: behindRaw.nodePools.map(json),
    podSets: behindRaw.podSets.map(json),
  };
  const found = READERS[which](db, behind, now);
  const sets = (behind.statefulSets ?? []).filter(s => owns(db, s));

  let up = found.ready;
  if (up === undefined) {
    up = sets.length ? sum(sets.map(s => s.status?.readyReplicas ?? 0)) : null;
  }

  let health = found.health;
  if (health.state === 'ready' && up === null && found.engine === 'Redis') {
    // Redis is only as healthy as its copies, and there are none to count.
    health = behind.statefulSets
      ? notUp(db, now, 'Nothing is running for it.')
      : unknown('Its StatefulSets cannot be read, so its state is not known.');
  }

  const { name, namespace: ns = '' } = db.metadata ?? {};
  return {
    key: db.metadata?.uid || `${found.crd}/${ns}/${name}`,
    name,
    ns,
    engine: found.engine,
    shape: found.shape ?? null,
    kind: db.kind ?? '',
    crd: found.crd,
    version:
      found.version.find(Boolean) ??
      releaseOf(sets[0]?.spec?.template?.spec?.containers?.[0]?.image) ??
      null,
    health: checked(db, health, up, found.copies, now),
    ready: up,
    copies: found.copies,
    storage: found.storage,
    addresses: addressesOf(db, found, behind.services),
    secret: found.secret ?? null,
    conditions: conditionsOf(db),
    created: db.metadata?.creationTimestamp ?? null,
    record: db,
  };
}

/** Every database on the cluster, once each, by namespace and name. */
export function databasesOf(lists: DatabaseLists, behind: Behind, now = Date.now()): Database[] {
  const documentdbs = (lists.documentdb ?? []).map(json);
  const pgClusters = (lists.postgres ?? []).map(json);
  const found: Database[] = [];

  for (const which of Object.keys(READERS) as DatabaseKind[]) {
    for (const item of lists[which] ?? []) {
      const db = json(item);
      // DocumentDB runs on a PostgreSQL cluster of its own. That is a part of
      // it, not a second database.
      if (which === 'postgres' && documentdbs.some(d => owns(d, db))) {
        continue;
      }
      const view = databaseOf(which, db, behind, now);
      if (which === 'documentdb') {
        const under = pgClusters.find(pg => owns(db, pg));
        if (under) {
          view.ready = count(under.status?.readyInstances) ?? 0;
          view.health = checked(db, view.health, view.ready, view.copies, now);
        }
      }
      // One cluster under OpenSearch's old and new names: the new one counts.
      if (
        which === 'opensearchOld' &&
        found.some(d => d.engine === view.engine && d.ns === view.ns && d.name === view.name)
      ) {
        continue;
      }
      found.push(view);
    }
  }

  return found.sort((a, b) => a.ns.localeCompare(b.ns) || a.name.localeCompare(b.name));
}
