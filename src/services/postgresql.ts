/** PostgreSQL, run by CloudNativePG. */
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
  size('small', 0.5, '250m', '1', 'To try things out.'),
  size('medium', 2, '500m', '2', 'For most apps.'),
  size('large', 8, '2', '4', 'For busy apps.'),
];

/** A quarter of the memory, as PostgreSQL's own guide advises. */
const BUFFERS: Record<string, string> = { small: '128MB', medium: '512MB', large: '2GB' };

/** Those in EvoCloud's image catalog, kubeapp-cnpg_image_catalog in evocloud-paas. */
const IMAGES: Record<string, string> = {
  18: '18.7-202611160820-minimal-trixie@sha256:452a15584e2aa1ce658c4ae8538b5dc157eb031d41b82fd19882e0c03bcec01d',
  17: '17.12-202611160820-minimal-trixie@sha256:67faf4bab0efe261d48975eaa4719e9807bbeeefb75b8d25b6543fe7c3539575',
  16: '16.16-202611160820-minimal-trixie@sha256:836a4d140b80af5fb0fb9b43d7aea97304d3eb4d05a422e9d38e7f6b7dd67aae',
};

/** Names PostgreSQL and its program keep for themselves. */
const TAKEN = /^(postgres|template[01]|streaming_replica|cnpg_.*|pg_.*)$/;

export const postgresql: Service = {
  id: 'postgresql',
  name: 'PostgreSQL',
  engine: 'postgres',
  program: {
    name: 'CloudNativePG',
    docs: 'https://cloudnative-pg.io/docs/',
    image: /(^|\/)cloudnative-pg([:@]|$)/,
    serves: ({ env, configs }) =>
      listed(env('WATCH_NAMESPACE') ?? configs.find(c => c.WATCH_NAMESPACE)?.WATCH_NAMESPACE),
    chart: {
      name: 'cloudnative-pg-operator',
      namespace: 'cnpg-system',
      url: 'oci://ghcr.io/cloudnative-pg/charts/cloudnative-pg',
      version: '0.29.*',
      values: {},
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
    {
      type: 'choice',
      key: 'version',
      label: 'Version',
      choices: [
        { value: '18', label: '18 (newest)' },
        { value: '17', label: '17' },
        { value: '16', label: '16' },
      ],
      cards: true,
      hint: 'Take the newest, unless your app asks for another.',
    },
    {
      type: 'text',
      key: 'database',
      label: 'Database name',
      start: 'app',
      hint: 'The first database in it, and the user it belongs to.',
      problem: value =>
        !/^[a-z][a-z0-9_]{0,62}$/.test(value.trim())
          ? 'Use small letters, numbers and _, starting with a letter.'
          : TAKEN.test(value.trim())
          ? 'PostgreSQL keeps this name for itself.'
          : null,
    },
  ],
  main: 'Cluster',
  objects: form => {
    const database = form.database.trim();
    return [
      {
        apiVersion: 'postgresql.cnpg.io/v1',
        kind: 'Cluster',
        metadata: meta(form),
        spec: {
          imageName: `ghcr.io/cloudnative-pg/postgresql:${IMAGES[form.version]}`,
          bootstrap: { initdb: { database, owner: database } },
          enableSuperuserAccess: false,
          storage: form.disks ? { storageClass: form.disks } : {},
          affinity: { enablePodAntiAffinity: true, podAntiAffinityType: 'preferred' },
        },
      },
    ];
  },
  set: ({ spec }, { copies, size, storage }) => {
    if (copies) {
      const isMany = Number(copies) > 1;
      spec.instances = Number(copies);
      // It keeps the last copy from being moved, so a server with a single one
      // could never be emptied.
      spec.enablePDB = isMany;
      spec.postgresql = { ...spec.postgresql };
      delete spec.postgresql.synchronous;
      if (isMany) {
        // A second copy has it before the app is told it is saved.
        spec.postgresql.synchronous = { method: 'any', number: 1, dataDurability: 'preferred' };
      }
    }
    if (size && size !== CUSTOM) {
      spec.resources = resourcesOf(SIZES, size);
      spec.postgresql = {
        ...spec.postgresql,
        parameters: { ...spec.postgresql?.parameters, shared_buffers: BUFFERS[size] },
      };
    }
    if (storage) {
      spec.storage = { ...spec.storage, size: diskOf({ storage }) };
    }
  },
  read: objects => {
    const { spec } = ofKind(objects, 'Cluster')!;
    return {
      copies: String(spec.instances),
      size: sizeOf(SIZES, spec.resources),
      storage: gigabytes(spec.storage?.size),
    };
  },
  needs: form => ({
    memory: Number(form.copies) * memoryEach(SIZES, form),
    disk: Number(form.copies) * Number(form.storage),
  }),
  beforeOrdering: form => (form.copies === '1' ? [ONE_COPY] : []),
  pods: name => `cnpg.io/cluster=${name}`,
  login: name => `${name}-app`,
  settings: () => [{ name: 'DATABASE_URL', key: 'uri' }],
};
