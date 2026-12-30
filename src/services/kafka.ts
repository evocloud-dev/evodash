/** Kafka, run by Strimzi. */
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

const API = 'kafka.strimzi.io/v1';

const SIZES = [
  size('small', 1, '250m', '1', 'To try things out.'),
  size('medium', 4, '1', '2', 'For most apps.'),
  size('large', 8, '2', '4', 'For busy apps.'),
];

/** Looks after users and topics, beside the copies. In GB, for both its parts. */
const HELPERS = 1;
const HELPER = {
  resources: {
    requests: { cpu: '50m', memory: '512Mi' },
    limits: { cpu: '500m', memory: '512Mi' },
  },
};

const LOGIN = { authentication: { type: 'scram-sha-512' } };

export const kafka: Service = {
  id: 'kafka',
  name: 'Kafka',
  engine: 'kafka',
  program: {
    name: 'Strimzi',
    docs: 'https://strimzi.io/docs/operators/latest/overview',
    image: /(^|\/)strimzi\/operator([:@]|$)/,
    serves: ({ env, own }) => {
      const names = env('STRIMZI_NAMESPACE') ?? own;
      return names === '*' ? () => true : listed(names);
    },
    chart: {
      name: 'strimzi-kafka-operator',
      namespace: 'strimzi-kafka-cluster',
      url: 'oci://quay.io/strimzi-helm/strimzi-kafka-operator',
      version: '1.3.*',
      values: { watchAnyNamespace: true },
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
    {
      type: 'choice',
      key: 'days',
      label: 'Keep events for',
      choices: [
        { value: '1', label: '1 day' },
        { value: '3', label: '3 days' },
        { value: '7', label: '7 days' },
        { value: '30', label: '30 days' },
      ],
      cards: true,
      start: '3',
      editable: true,
      hint: 'Older ones are removed. The longer, the more disk it needs.',
    },
    storageField(20, 'Kafka stops when its disk is full, so leave some room.'),
  ],
  main: 'Kafka',
  objects: form => {
    const copies = Number(form.copies);
    const enough = copies > 1 ? 2 : 1;
    const labels = { 'strimzi.io/cluster': form.name };
    return [
      {
        apiVersion: API,
        kind: 'Kafka',
        metadata: meta(form),
        spec: {
          kafka: {
            // No version: Strimzi takes the newest it knows, and refuses others.
            listeners: [
              { name: 'plain', port: 9092, type: 'internal', tls: false, ...LOGIN },
              { name: 'tls', port: 9093, type: 'internal', tls: true, ...LOGIN },
            ],
            config: {
              'default.replication.factor': copies,
              'min.insync.replicas': enough,
              'offsets.topic.replication.factor': copies,
              'transaction.state.log.replication.factor': copies,
              'transaction.state.log.min.isr': enough,
            },
          },
          entityOperator: { topicOperator: HELPER, userOperator: HELPER },
        },
      },
      {
        apiVersion: API,
        kind: 'KafkaNodePool',
        metadata: { ...meta(form, '-pool'), labels },
        spec: {
          replicas: copies,
          roles: ['controller', 'broker'],
          storage: {
            type: 'jbod',
            volumes: [
              {
                id: 0,
                type: 'persistent-claim',
                kraftMetadata: 'shared',
                deleteClaim: true,
                ...(form.disks && { class: form.disks }),
              },
            ],
          },
          template: { pod: { affinity: apart(labels) } },
        },
      },
      {
        apiVersion: API,
        kind: 'KafkaUser',
        metadata: { ...meta(form, '-user'), labels },
        spec: LOGIN,
      },
    ];
  },
  set: ({ kind, spec }, { size, storage, days }) => {
    if (kind === 'Kafka' && days) {
      spec.kafka.config = { ...spec.kafka.config, 'log.retention.hours': Number(days) * 24 };
    }
    if (kind === 'KafkaNodePool') {
      if (size && size !== CUSTOM) {
        spec.resources = resourcesOf(SIZES, size);
      }
      if (storage) {
        spec.storage.volumes[0].size = diskOf({ storage });
      }
    }
  },
  read: objects => {
    const { config } = ofKind(objects, 'Kafka')!.spec.kafka;
    const pool = ofKind(objects, 'KafkaNodePool')?.spec;
    return {
      copies: String(pool?.replicas ?? 1),
      size: sizeOf(SIZES, pool?.resources),
      storage: gigabytes(pool?.storage?.volumes?.[0]?.size),
      // Kafka's own default is a week.
      days: String(Number(config?.['log.retention.hours'] ?? 168) / 24),
    };
  },
  needs: form => ({
    memory: Number(form.copies) * memoryEach(SIZES, form) + HELPERS,
    disk: Number(form.copies) * Number(form.storage),
  }),
  beforeOrdering: form => (form.copies === '1' ? [ONE_COPY] : []),
  pods: name => `strimzi.io/cluster=${name}`,
  login: name => `${name}-user`,
  settings: (name, namespace) => [
    { name: 'KAFKA_BROKERS', value: `${name}-kafka-bootstrap.${namespace}.svc:9092` },
    { name: 'KAFKA_SECURITY_PROTOCOL', value: 'SASL_PLAINTEXT' },
    { name: 'KAFKA_SASL_MECHANISM', value: 'SCRAM-SHA-512' },
    { name: 'KAFKA_USERNAME', value: `${name}-user` },
    { name: 'KAFKA_PASSWORD', key: 'password' },
  ],
};
