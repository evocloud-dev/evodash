/** ClickHouse, run by Altinity's operator. */
import yaml from 'js-yaml';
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
import { Installed, Service } from './types';

const SIZES = [
  size('small', 2, '500m', '2', 'To try things out.'),
  size('medium', 8, '2', '4', 'For most reports.'),
  size('large', 16, '4', '8', 'For very large amounts of data.'),
];

/** The version EvoCloud uses, kubeapp-clickhouse_cluster in evocloud-paas. */
const VERSION = '26.3.64.10001.altinitystable';

/** Keeps two copies the same. Three of them, so one may fail. */
const KEEPERS = { count: 3, memory: 0.5, disk: 5 };

/** What the login is called in ClickHouse. */
const USER = 'app';
const loginOf = (name: string) => `${name}-login`;

/** Patterns have to fit the whole name. */
const fits = (patterns: string[], namespace: string) =>
  patterns.some(pattern => {
    try {
      return new RegExp(`^(?:${pattern})$`).test(namespace);
    } catch {
      return pattern === namespace;
    }
  });

function serves({ env, own, configs }: Installed) {
  const named = env('WATCH_NAMESPACE') || env('WATCH_NAMESPACES');
  if (named) {
    return listed(named);
  }
  let include: string[] = [];
  let exclude: string[] = [];
  const text = configs.find(c => c['config.yaml'])?.['config.yaml'];
  try {
    const found = (yaml.load(text ?? '') as any)?.watch?.namespaces;
    include = (Array.isArray(found) ? found : found?.include) ?? [];
    exclude = found?.exclude ?? [];
  } catch {
    // Not readable: what it does without any settings holds.
  }
  if (!include.length && env('WATCH_NAMESPACES') === undefined && own !== 'kube-system') {
    include = [own];
  }
  return (namespace: string) =>
    (!include.length || fits(include, namespace)) && !fits(exclude, namespace);
}

const claim = (name: string, form: { disks?: string }, storage?: string) => ({
  name,
  reclaimPolicy: 'Delete',
  spec: {
    accessModes: ['ReadWriteOnce'],
    ...(form.disks && { storageClassName: form.disks }),
    resources: { requests: { ...(storage && { storage }) } },
  },
});

export const clickhouse: Service = {
  id: 'clickhouse',
  name: 'ClickHouse',
  engine: 'clickhouse',
  program: {
    name: 'ClickHouse Operator',
    docs: 'https://docs.altinity.com/altinitykubernetesoperator/',
    image: /(^|\/)clickhouse-operator([:@]|$)/,
    serves,
    chart: {
      name: 'clickhouse-operator',
      namespace: 'clickhouse-cluster',
      url: 'oci://ghcr.io/altinity/clickhouse-operator-helm-chart/altinity-clickhouse-operator',
      version: '0.27.*',
      values: {
        configs: { files: { 'config.yaml': { watch: { namespaces: { include: ['.*'] } } } } },
      },
    },
  },
  fields: [
    {
      type: 'choice',
      key: 'copies',
      label: 'Copies',
      choices: [
        { value: '1', label: 'One', detail: 'To try things out.' },
        { value: '2', label: 'Two', detail: 'Keeps going if one fails.' },
      ],
      cards: true,
      hint: form =>
        form.copies === '2'
          ? 'Make your tables “ReplicatedMergeTree”. Only those are on both. Cannot be changed later.'
          : 'Cannot be changed later.',
    },
    sizeField(SIZES),
    storageField(20),
  ],
  main: 'ClickHouseInstallation',
  objects: form => {
    const copies = Number(form.copies);
    const keeper = `${form.name}-keeper`;
    return [
      // First, because ClickHouse does not start without its password.
      {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: meta(form, '-login'),
        type: 'Opaque',
        stringData: { username: USER },
      },
      {
        apiVersion: 'clickhouse.altinity.com/v1',
        kind: 'ClickHouseInstallation',
        metadata: meta(form),
        spec: {
          configuration: {
            users: {
              [`${USER}/password`]: {
                valueFrom: { secretKeyRef: { name: loginOf(form.name), key: 'password' } },
              },
              // Without this only ClickHouse itself could sign in.
              [`${USER}/networks/ip`]: ['::/0'],
            },
            clusters: [{ name: 'main', layout: { shardsCount: 1, replicasCount: copies } }],
            ...(copies > 1 && { zookeeper: { nodes: [{ host: `keeper-${keeper}`, port: 2181 }] } }),
          },
          defaults: { templates: { podTemplate: 'server', dataVolumeClaimTemplate: 'data' } },
          templates: {
            podTemplates: [
              {
                name: 'server',
                spec: {
                  affinity: apart({ 'clickhouse.altinity.com/chi': form.name }),
                  containers: [
                    { name: 'clickhouse', image: `altinity/clickhouse-server:${VERSION}` },
                  ],
                },
              },
            ],
            volumeClaimTemplates: [claim('data', form)],
          },
        },
      },
      ...(copies > 1
        ? [
            {
              apiVersion: 'clickhouse-keeper.altinity.com/v1',
              kind: 'ClickHouseKeeperInstallation',
              metadata: meta(form, '-keeper'),
              spec: {
                configuration: {
                  clusters: [{ name: 'keeper', layout: { replicasCount: KEEPERS.count } }],
                },
                defaults: { templates: { podTemplate: 'keeper', volumeClaimTemplate: 'data' } },
                templates: {
                  podTemplates: [
                    {
                      name: 'keeper',
                      spec: {
                        affinity: apart({ 'clickhouse-keeper.altinity.com/chk': keeper }),
                        containers: [
                          {
                            name: 'clickhouse-keeper',
                            image: `altinity/clickhouse-keeper:${VERSION}`,
                            resources: {
                              requests: { cpu: '100m', memory: '512Mi' },
                              limits: { cpu: '1', memory: '512Mi' },
                            },
                          },
                        ],
                        securityContext: { fsGroup: 101 },
                      },
                    },
                  ],
                  volumeClaimTemplates: [claim('data', form, `${KEEPERS.disk}Gi`)],
                },
              },
            },
          ]
        : []),
    ];
  },
  set: ({ kind, spec }, { size, storage }) => {
    if (kind !== 'ClickHouseInstallation') {
      return;
    }
    if (size && size !== CUSTOM) {
      spec.templates.podTemplates[0].spec.containers[0].resources = resourcesOf(SIZES, size);
    }
    if (storage) {
      spec.templates.volumeClaimTemplates[0].spec.resources.requests.storage = diskOf({ storage });
    }
  },
  read: objects => {
    const { configuration, templates } = ofKind(objects, 'ClickHouseInstallation')!.spec;
    return {
      copies: String(configuration.clusters[0].layout?.replicasCount ?? 1),
      size: sizeOf(SIZES, templates.podTemplates[0].spec.containers[0].resources),
      storage: gigabytes(templates.volumeClaimTemplates[0].spec.resources?.requests?.storage),
    };
  },
  needs: form => {
    const copies = Number(form.copies);
    const keepers = copies > 1 ? KEEPERS.count : 0;
    return {
      memory: copies * memoryEach(SIZES, form) + keepers * KEEPERS.memory,
      disk: copies * Number(form.storage) + keepers * KEEPERS.disk,
    };
  },
  beforeOrdering: form =>
    form.copies === '1'
      ? [ONE_COPY]
      : ['Three small helpers come with it, which keep both copies the same.'],
  pods: name => `clickhouse.altinity.com/chi=${name}`,
  login: loginOf,
  settings: (name, namespace) => [
    { name: 'CLICKHOUSE_URL', value: `http://clickhouse-${name}.${namespace}.svc:8123` },
    { name: 'CLICKHOUSE_USER', key: 'username' },
    { name: 'CLICKHOUSE_PASSWORD', key: 'password' },
  ],
};
