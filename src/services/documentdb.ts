/** DocumentDB, which speaks MongoDB's language and keeps its data in PostgreSQL. */
import {
  CUSTOM,
  diskOf,
  gigabytes,
  memoryEach,
  meta,
  ofKind,
  ONE_COPY,
  size,
  sizeField,
  sizeOf,
  storageField,
} from './shared';
import { Service } from './types';

// It sets aside all the processor it may use, so both are the same here.
const SIZES = [
  size('small', 2, '1', '1', 'To try things out.'),
  size('medium', 4, '2', '2', 'For most apps.'),
  size('large', 8, '4', '4', 'For busy apps.'),
];

/** Not “app”: the PostgreSQL underneath may have one of its own. */
const USER = 'appuser';
const loginOf = (name: string) => `${name}-login`;

/** Its own certificate is made on the spot, so an app cannot check who signed it. */
const OPTIONS =
  'directConnection=true&authMechanism=SCRAM-SHA-256&tls=true&tlsAllowInvalidCertificates=true&replicaSet=rs0';

export const documentdb: Service = {
  id: 'documentdb',
  name: 'DocumentDB',
  engine: 'documentdb',
  program: {
    name: 'DocumentDB Operator',
    docs: 'https://documentdb.io/documentdb-kubernetes-operator/',
    image: /(^|\/)documentdb-kubernetes-operator\/operator([:@]|$)/,
    serves: () => () => true,
    needsCertManager: true,
    chart: {
      name: 'documentdb-operator',
      namespace: 'documentdb-operator',
      url: 'oci://ghcr.io/documentdb/documentdb-operator',
      version: '1.1.*',
      values: { walReplica: false, 'cloudnative-pg': { namespaceOverride: 'cnpg-system' } },
    },
    // It runs on CloudNativePG. Two of those would get in each other's way.
    brings: {
      service: 'postgresql',
      unlessIn: namespace => ({
        'cloudnative-pg': { enabled: false, namespaceOverride: namespace },
      }),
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
      editable: true,
    },
    sizeField(SIZES),
    storageField(10),
  ],
  main: 'DocumentDB',
  objects: form => [
    // First, because DocumentDB does not start without its login.
    {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: meta(form, '-login'),
      type: 'Opaque',
      stringData: { username: USER },
    },
    {
      // The only one the version EvoCloud installs knows. Newer ones know it too.
      apiVersion: 'documentdb.io/preview',
      kind: 'DocumentDB',
      metadata: meta(form),
      spec: {
        nodeCount: 1,
        documentDbCredentialSecret: loginOf(form.name),
        exposeViaService: { serviceType: 'ClusterIP' },
        resource: {
          storage: {
            // As for the others: deleting it deletes its data.
            persistentVolumeReclaimPolicy: 'Delete',
            ...(form.disks && { storageClass: form.disks }),
          },
        },
      },
    },
  ],
  set: ({ kind, spec }, { copies, size, storage }) => {
    if (kind !== 'DocumentDB') {
      return;
    }
    if (copies) {
      spec.instancesPerNode = Number(copies);
    }
    const picked = size !== CUSTOM && SIZES.find(s => s.value === size);
    if (picked) {
      spec.resource.memory = `${picked.memory}Gi`;
      spec.resource.cpu = picked.cpu;
    }
    if (storage) {
      spec.resource.storage.pvcSize = diskOf({ storage });
    }
  },
  read: objects => {
    const { instancesPerNode, resource } = ofKind(objects, 'DocumentDB')!.spec;
    return {
      copies: String(instancesPerNode ?? 1),
      size: sizeOf(SIZES, {
        limits: { memory: resource.memory },
        requests: { cpu: resource.cpu },
      }),
      storage: gigabytes(resource.storage?.pvcSize),
    };
  },
  needs: form => ({
    memory: Number(form.copies) * memoryEach(SIZES, form),
    disk: Number(form.copies) * Number(form.storage),
  }),
  beforeOrdering: form => [
    'It is not MongoDB itself. Most apps made for MongoDB work with it, so try yours first.',
    ...(form.copies === '1' ? [ONE_COPY] : []),
  ],
  // Those of the PostgreSQL it runs on.
  pods: name => `cnpg.io/cluster=${name}`,
  login: loginOf,
  settings: (name, namespace) => [
    { name: 'MONGODB_USERNAME', key: 'username' },
    { name: 'MONGODB_PASSWORD', key: 'password' },
    {
      name: 'MONGODB_URL',
      value:
        `mongodb://$(MONGODB_USERNAME):$(MONGODB_PASSWORD)` +
        `@documentdb-service-${name}.${namespace}.svc:10260/?${OPTIONS}`,
    },
  ],
};
