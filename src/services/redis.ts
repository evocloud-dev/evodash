/** Redis, run by the Redis operator of Opstree. */
import {
  apart,
  CUSTOM,
  diskOf,
  gigabytes,
  listed,
  memoryEach,
  meta,
  ofKind,
  ONE_COPY,
  resourcesOf,
  size,
  sizeField,
  sizeOf,
  storageField,
} from './shared';
import { Service } from './types';

const SIZES = [
  size('small', 0.5, '100m', '1', 'To try things out.'),
  size('medium', 2, '250m', '1', 'For most apps.'),
  size('large', 8, '500m', '2', 'For busy apps.'),
];

const VERSION = 'v8.2.9';

/** Sentinel: notices that the main copy failed and picks another. */
const WATCHERS = { count: 3, memory: 0.125 };

const loginOf = (name: string) => `${name}-login`;
const labelsOf = (name: string) => ({ app: name, redis_setup_type: 'replication' });

export const redis: Service = {
  id: 'redis',
  name: 'Redis',
  engine: 'redisReplication',
  program: {
    name: 'Redis Operator',
    docs: 'https://redis-operator.opstree.dev/docs/',
    image: /(^|\/)redis-operator([:@]|$)/,
    serves: ({ env }) => listed(env('WATCH_NAMESPACE')),
    chart: {
      name: 'redis-operator',
      namespace: 'redis-operator',
      url: 'oci://ghcr.io/ot-container-kit/charts/redis-operator',
      version: '0.27.*',
      // Without the extra check EvoCloud adds: it is for a shape of Redis that
      // is not offered here, and needs cert-manager.
      values: { featureGates: { GenerateConfigInInitContainer: true } },
    },
  },
  fields: [
    {
      type: 'choice',
      key: 'copies',
      label: 'Copies',
      choices: [
        { value: '1', label: 'One', detail: 'To try things out.' },
        { value: '3', label: 'Three', detail: 'Another takes over if one fails.' },
      ],
      cards: true,
      hint: 'Cannot be changed later.',
    },
    {
      ...sizeField(SIZES),
      hint: 'Everything you keep in Redis has to fit in its memory. About a quarter is left free.',
    },
    storageField(5, 'So nothing is lost in a restart. At least twice the memory is best.'),
  ],
  main: 'RedisReplication',
  objects: form => {
    const copies = Number(form.copies);
    const isSafe = copies > 1;
    return [
      // First, because Redis does not start without its password.
      {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: meta(form, '-login'),
        type: 'Opaque',
        stringData: {},
      },
      {
        apiVersion: 'redis.redis.opstreelabs.in/v1beta2',
        kind: 'RedisReplication',
        metadata: meta(form),
        spec: {
          clusterSize: copies,
          kubernetesConfig: {
            image: `quay.io/opstree/redis:${VERSION}`,
            imagePullPolicy: 'IfNotPresent',
            redisSecret: { name: loginOf(form.name), key: 'password' },
          },
          // The rest is for what Redis needs besides the data.
          redisConfig: { maxMemoryPercentOfLimit: 75 },
          podSecurityContext: { runAsUser: 1000, fsGroup: 1000 },
          affinity: apart(labelsOf(form.name)),
          storage: {
            volumeClaimTemplate: {
              spec: {
                accessModes: ['ReadWriteOnce'],
                ...(form.disks && { storageClassName: form.disks }),
                resources: { requests: {} },
              },
            },
          },
          ...(isSafe && {
            sentinel: {
              size: WATCHERS.count,
              image: `quay.io/opstree/redis-sentinel:${VERSION}`,
              imagePullPolicy: 'IfNotPresent',
              // Copies get another IP address when they restart. Their names stay.
              resolveHostnames: 'yes',
              announceHostnames: 'yes',
              resources: {
                requests: { cpu: '50m', memory: '128Mi' },
                limits: { cpu: '200m', memory: '128Mi' },
              },
              affinity: apart({ app: `${form.name}-s` }),
            },
          }),
        },
      },
    ];
  },
  set: ({ kind, spec }, { size, storage }) => {
    if (kind !== 'RedisReplication') {
      return;
    }
    if (size && size !== CUSTOM) {
      spec.kubernetesConfig.resources = resourcesOf(SIZES, size);
    }
    if (storage) {
      spec.storage.volumeClaimTemplate.spec.resources.requests.storage = diskOf({ storage });
    }
  },
  read: objects => {
    const { clusterSize, kubernetesConfig, storage } = ofKind(objects, 'RedisReplication')!.spec;
    return {
      copies: String(clusterSize),
      size: sizeOf(SIZES, kubernetesConfig.resources),
      storage: gigabytes(storage?.volumeClaimTemplate?.spec?.resources?.requests?.storage),
    };
  },
  needs: form => {
    const copies = Number(form.copies);
    return {
      memory:
        copies * memoryEach(SIZES, form) + (copies > 1 ? WATCHERS.count * WATCHERS.memory : 0),
      disk: copies * Number(form.storage),
    };
  },
  beforeOrdering: form =>
    form.copies === '1'
      ? [ONE_COPY]
      : [
          'Three small helpers come with it, which notice when a copy fails.',
          'When another copy takes over, your app is without Redis for up to a minute.',
        ],
  pods: name => `app=${name}`,
  login: loginOf,
  settings: (name, namespace) => [
    { name: 'REDIS_PASSWORD', key: 'password' },
    {
      name: 'REDIS_URL',
      value: `redis://:$(REDIS_PASSWORD)@${name}-master.${namespace}.svc:6379`,
    },
  ],
};
