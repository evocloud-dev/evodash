/** OpenSearch, run by its own operator. */
import {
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
  size('small', 2, '500m', '1', 'To try things out.'),
  size('medium', 4, '1', '2', 'For most apps.'),
  size('large', 16, '2', '4', 'For very large amounts of data.'),
];

/** The version EvoCloud uses, kubeapp-opensearch_cluster in evocloud-paas. */
const VERSION = '3.4.0';

export const opensearch: Service = {
  id: 'opensearch',
  name: 'OpenSearch',
  engine: 'opensearch',
  program: {
    name: 'OpenSearch Operator',
    docs: 'https://github.com/opensearch-project/opensearch-k8s-operator/blob/main/docs/userguide/main.md',
    image: /(^|\/)opensearch-operator([:@]|$)/,
    serves: ({ arg }) => listed(arg('watch-namespace')),
    needsCertManager: true,
    chart: {
      name: 'opensearch-operator',
      namespace: 'opensearch-operator',
      url: 'oci://ghcr.io/evocloud-dev/charts/opensearch-operator',
      version: '3.0.*',
      values: {
        manager: { dnsBase: 'cluster.local', loglevel: 'error' },
        legacyAPI: { enabled: false },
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
        { value: '3', label: 'Three', detail: 'Keeps going if one fails.' },
      ],
      cards: true,
      hint: 'Cannot be changed later.',
    },
    sizeField(SIZES),
    storageField(20, 'It stops taking new data when its disk is nearly full, so leave some room.'),
  ],
  main: 'OpenSearchCluster',
  objects: form => {
    const copies = Number(form.copies);
    return [
      {
        apiVersion: 'opensearch.org/v1',
        kind: 'OpenSearchCluster',
        metadata: meta(form),
        spec: {
          general: {
            serviceName: form.name,
            version: VERSION,
            httpPort: 9200,
            // As for the others: deleting it deletes its data.
            persistentVolumeClaimRetentionPolicy: { whenDeleted: 'Delete', whenScaled: 'Retain' },
            // It would wait for ever for a place to put a second copy of the data.
            ...(copies === 1 && {
              additionalConfig: { 'cluster.default_number_of_replicas': '0' },
            }),
          },
          security: { tls: { transport: { generate: true }, http: { generate: true } } },
          nodePools: [
            {
              component: 'nodes',
              replicas: copies,
              roles: ['cluster_manager', 'data'],
              ...(form.disks && {
                persistence: {
                  pvc: { storageClass: form.disks, accessModes: ['ReadWriteOnce'] },
                },
              }),
            },
          ],
        },
      },
    ];
  },
  set: ({ spec }, { size, storage }) => {
    const [pool] = spec.nodePools;
    if (size && size !== CUSTOM) {
      pool.resources = resourcesOf(SIZES, size);
    }
    if (storage) {
      pool.diskSize = diskOf({ storage });
    }
  },
  read: objects => {
    const [pool] = ofKind(objects, 'OpenSearchCluster')!.spec.nodePools;
    return {
      copies: String(pool.replicas),
      size: sizeOf(SIZES, pool.resources),
      storage: gigabytes(pool.diskSize),
    };
  },
  needs: form => ({
    memory: Number(form.copies) * memoryEach(SIZES, form),
    disk: Number(form.copies) * Number(form.storage),
  }),
  beforeOrdering: form => [
    'Its address starts with https, with a certificate of its own. Tell your app to accept it.',
    ...(form.copies === '1' ? [ONE_COPY] : []),
  ],
  pods: name => `opensearch.org/opensearch-cluster=${name}`,
  login: name => `${name}-admin-password`,
  settings: (name, namespace) => [
    { name: 'OPENSEARCH_URL', value: `https://${name}.${namespace}.svc:9200` },
    { name: 'OPENSEARCH_USERNAME', key: 'username' },
    { name: 'OPENSEARCH_PASSWORD', key: 'password' },
  ],
};
