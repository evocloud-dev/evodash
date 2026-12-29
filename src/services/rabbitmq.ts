/** RabbitMQ, run by its own Cluster Operator. */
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
  size('small', 1, '250m', '1', 'To try things out.'),
  size('medium', 2, '500m', '2', 'For most apps.'),
  size('large', 8, '2', '4', 'For busy apps.'),
];

export const rabbitmq: Service = {
  id: 'rabbitmq',
  name: 'RabbitMQ',
  engine: 'rabbitmq',
  program: {
    name: 'RabbitMQ Cluster Operator',
    docs: 'https://www.rabbitmq.com/kubernetes/operator/operator-overview',
    image: /(^|\/)(rabbitmq-)?cluster-operator([:@]|$)/,
    serves: ({ env }) => listed(env('OPERATOR_SCOPE_NAMESPACE')),
    chart: {
      name: 'rabbitmq-operator',
      namespace: 'rabbitmq-system',
      url: 'oci://registry-1.docker.io/bitnamicharts/rabbitmq-cluster-operator',
      version: '4.4.*',
      // Bitnami moved its free images there.
      values: {
        clusterOperator: {
          image: {
            repository: 'bitnamilegacy/rabbitmq-cluster-operator',
            tag: '2.16.1-debian-12-r0',
          },
        },
        msgTopologyOperator: {
          image: {
            repository: 'bitnamilegacy/rmq-messaging-topology-operator',
            tag: '1.17.4-debian-12-r0',
          },
        },
        global: { security: { allowInsecureImages: true } },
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
      editable: true,
      hint: form =>
        form.copies === '3'
          ? 'Make your queues “quorum” queues in your app. Only those are kept on all three.'
          : null,
      problem: (value, _form, { before }) =>
        before && Number(value) < Number(before.copies)
          ? 'RabbitMQ cannot go back to fewer copies.'
          : null,
    },
    sizeField(SIZES),
    storageField(10, 'For messages that wait to be picked up.'),
  ],
  main: 'RabbitmqCluster',
  objects: form => [
    {
      apiVersion: 'rabbitmq.com/v1beta1',
      kind: 'RabbitmqCluster',
      metadata: meta(form),
      spec: {
        // Named, because the program EvoCloud installs would take one from
        // Bitnami that can no longer be downloaded.
        image: 'docker.io/library/rabbitmq:4.2.9-management',
        persistence: form.disks ? { storageClassName: form.disks } : {},
        affinity: apart({ 'app.kubernetes.io/name': form.name }),
      },
    },
  ],
  set: ({ spec }, { copies, size, storage }) => {
    if (copies) {
      spec.replicas = Number(copies);
    }
    if (size && size !== CUSTOM) {
      spec.resources = resourcesOf(SIZES, size);
    }
    if (storage) {
      spec.persistence = { ...spec.persistence, storage: diskOf({ storage }) };
    }
  },
  read: objects => {
    const { spec } = ofKind(objects, 'RabbitmqCluster')!;
    return {
      copies: String(spec.replicas ?? 1),
      size: sizeOf(SIZES, spec.resources),
      storage: gigabytes(spec.persistence?.storage),
    };
  },
  needs: form => ({
    memory: Number(form.copies) * memoryEach(SIZES, form),
    disk: Number(form.copies) * Number(form.storage),
  }),
  beforeOrdering: form => (form.copies === '1' ? [ONE_COPY] : []),
  pods: name => `app.kubernetes.io/name=${name}`,
  login: name => `${name}-default-user`,
  settings: () => [{ name: 'RABBITMQ_URL', key: 'connection_string' }],
};
