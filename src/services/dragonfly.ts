/** Dragonfly, run by its own operator. */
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

// It wants a quarter of a GB for each processor it may use.
const SIZES = [
  size('small', 1, '250m', '1', 'To try things out.'),
  size('medium', 4, '1', '2', 'For most apps.'),
  size('large', 16, '2', '4', 'For busy apps.'),
];

const loginOf = (name: string) => `${name}-login`;

export const dragonfly: Service = {
  id: 'dragonfly',
  name: 'Dragonfly',
  engine: 'dragonfly',
  program: {
    name: 'Dragonfly Operator',
    docs: 'https://www.dragonflydb.io/docs/getting-started/kubernetes-operator',
    image: /(^|\/)dragonflydb\/operator([:@]|$)/,
    serves: ({ env }) => listed(env('WATCH_NAMESPACE')),
    chart: {
      name: 'dragonflydb-operator',
      namespace: 'dragonfly-operator-system',
      url: 'oci://ghcr.io/dragonflydb/dragonfly-operator/helm/dragonfly-operator',
      version: '1.8.*',
      tag: 'v1.8.0',
      values: { manager: { image: { repository: 'ghcr.io/dragonflydb/operator' } } },
    },
  },
  fields: [
    {
      type: 'choice',
      key: 'copies',
      label: 'Copies',
      choices: [
        { value: '1', label: 'One', detail: 'To try things out.' },
        { value: '2', label: 'Two', detail: 'The other takes over if one fails.' },
      ],
      cards: true,
      editable: true,
    },
    {
      ...sizeField(SIZES),
      hint: 'Everything you keep in Dragonfly has to fit in its memory.',
    },
    {
      // Its operator does not make disks bigger.
      ...storageField(5),
      editable: false,
      hint: 'It saves its memory here every 15 minutes. Cannot be changed later.',
      problem: (value, form) => {
        const least = 2 * memoryEach(SIZES, form);
        return Number(value) < least
          ? `Take at least ${least} GB for this size: the old save stays until the new one is done.`
          : null;
      },
    },
  ],
  main: 'Dragonfly',
  objects: form => [
    // First, because Dragonfly does not start without its password.
    {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: meta(form, '-login'),
      type: 'Opaque',
      stringData: {},
    },
    {
      apiVersion: 'dragonflydb.io/v1alpha1',
      kind: 'Dragonfly',
      metadata: meta(form),
      spec: {
        authentication: { passwordFromSecret: { name: loginOf(form.name), key: 'password' } },
        // One save under one name. By default each has its own, until the disk is full.
        args: ['--dbfilename=dump'],
        affinity: apart({ app: form.name, 'app.kubernetes.io/name': 'dragonfly' }),
        snapshot: {
          cron: '*/15 * * * *',
          persistentVolumeClaimSpec: {
            accessModes: ['ReadWriteOnce'],
            ...(form.disks && { storageClassName: form.disks }),
            resources: { requests: {} },
          },
        },
        persistentVolumeClaimRetentionPolicy: { whenDeleted: 'Delete', whenScaled: 'Delete' },
      },
    },
  ],
  set: ({ kind, spec }, { copies, size, storage }) => {
    if (kind !== 'Dragonfly') {
      return;
    }
    if (copies) {
      spec.replicas = Number(copies);
    }
    if (size && size !== CUSTOM) {
      spec.resources = resourcesOf(SIZES, size);
    }
    if (storage) {
      spec.snapshot.persistentVolumeClaimSpec.resources.requests.storage = diskOf({ storage });
    }
  },
  read: objects => {
    const { replicas, resources, snapshot } = ofKind(objects, 'Dragonfly')!.spec;
    return {
      copies: String(replicas ?? 1),
      size: sizeOf(SIZES, resources),
      storage: gigabytes(snapshot?.persistentVolumeClaimSpec?.resources?.requests?.storage),
    };
  },
  needs: form => ({
    memory: Number(form.copies) * memoryEach(SIZES, form),
    disk: Number(form.copies) * Number(form.storage),
  }),
  beforeOrdering: form => [
    'After a crash, up to 15 minutes of changes can be gone.',
    ...(form.copies === '1' ? [ONE_COPY] : []),
  ],
  pods: name => `app=${name},app.kubernetes.io/name=dragonfly`,
  login: loginOf,
  settings: (name, namespace) => [
    { name: 'REDIS_PASSWORD', key: 'password' },
    { name: 'REDIS_URL', value: `redis://:$(REDIS_PASSWORD)@${name}.${namespace}.svc:6379` },
  ],
};
