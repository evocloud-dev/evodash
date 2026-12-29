/**
 * An AI gateway: one address and one key for several models.
 *
 * An order is a Deployment of agentgateway. Its settings are in the arguments and
 * name the keys only by variable. The keys are in two Secrets: the one for apps,
 * made here, and those of outside providers, which apps have no need to read.
 */
import { Field, Form } from '../clouds/types';
import { findNamespaces } from '../k8s/room';
import { newPassword, SERVICE_LABEL, waitingFor } from '../k8s/serviceOrders';
import { listed, namespaceField } from '../middleware/shared';
import { Middleware } from '../middleware/types';
import { modelHost, modelIn, podsIn, whyStopped } from './models';
import { locked, meta, podLabels } from './shared';

const ID = 'ai-gateway';
const IMAGE = 'ghcr.io/agentgateway/agentgateway:v1.8.1';
export const GATEWAY_PORT = 4000;
const HEALTH_PORT = 15021;

/** Changing it restarts the gateway, which reads its keys only when it starts. */
const KEYS_CHANGED = 'evocloud.dev/keys-changed';

/** The Secret with the key for apps, in its entry `key`. */
export const loginOf = (name: string) => `${name}-login`;
const providersOf = (name: string) => `${name}-providers`;

export interface Outside {
  /** Goes before the name of a model: `openai/…`. */
  id: string;
  name: string;
  provider: string;
  keyName: string;
  /** Where to get a key. */
  keys: string;
}

export const OUTSIDE: Outside[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    provider: 'openAI',
    keyName: 'OPENAI_API_KEY',
    keys: 'platform.openai.com/api-keys',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    provider: 'anthropic',
    keyName: 'ANTHROPIC_API_KEY',
    keys: 'platform.claude.com/settings/keys',
  },
  {
    id: 'gemini',
    name: 'Google',
    provider: 'gemini',
    keyName: 'GEMINI_API_KEY',
    keys: 'aistudio.google.com/apikey',
  },
];

/** A model of ours in the form: `own:web/tiny`. */
const OWN = 'own:';
const ownIn = (form: Form) =>
  Object.keys(form)
    .filter(key => key.startsWith(OWN) && form[key])
    .map(key => {
      const [namespace, name] = key.slice(OWN.length).split('/');
      return { key, namespace, name };
    });

const outsideIn = (form: Form) => OUTSIDE.filter(({ id }) => form[id]);

const keyField = (id: string) => `${id}Key`;
const typed = (form: Form, id: string) => String(form[keyField(id)] ?? '').trim();

export const settingsOf = (form: Form) => ({
  config: { adminAddr: 'off', readinessAddr: `0.0.0.0:${HEALTH_PORT}` },
  llm: {
    port: GATEWAY_PORT,
    models: [
      ...ownIn(form).map(({ namespace, name }) => ({
        name,
        provider: { custom: { formats: [{ type: 'completions' }, { type: 'embeddings' }] } },
        params: { model: name, baseUrl: `http://${modelHost(name, namespace)}/v1` },
      })),
      ...outsideIn(form).map(({ id, provider, keyName }) => ({
        name: `${id}/*`,
        provider,
        params: { apiKey: `$${keyName}` },
        transformation: { model: `llmRequest.model.stripPrefix("${id}/")` },
      })),
    ],
    policies: {
      // Left alone, it also lets those in who have no key.
      apiKey: { mode: 'strict', keys: [{ key: '$GATEWAY_KEY' }] },
    },
  },
});

const containerOf = (object: any) => object.spec.template.spec.containers[0];

const settingsIn = (object: any): any => {
  const { args = [] } = containerOf(object);
  try {
    return JSON.parse(args[args.indexOf('--config') + 1]) ?? {};
  } catch {
    return {};
  }
};

/** What it leads to, as apps ask for it. */
export function modelsIn(object: any): { own: string[]; outside: Outside[] } {
  const names: string[] = (settingsIn(object).llm?.models ?? []).map((m: any) => m.name);
  return {
    own: names.filter(name => !name.endsWith('/*')),
    outside: OUTSIDE.filter(({ id }) => names.includes(`${id}/*`)),
  };
}

const read = (object: any): Form => ({
  ...Object.fromEntries(
    (settingsIn(object).llm?.models ?? []).flatMap(({ params }: any) => {
      const [, name, namespace] = /^http:\/\/([^./]+)\.([^./]+)\.svc:/.exec(params?.baseUrl) ?? [];
      return name ? [[`${OWN}${namespace}/${name}`, true]] : [];
    })
  ),
  ...Object.fromEntries(
    OUTSIDE.map(({ id }) => [id, modelsIn(object).outside.some(o => o.id === id)])
  ),
});

export const AI_GATEWAY: Middleware = {
  id: ID,
  name: 'AI Gateway',
  api: { group: 'apps', base: '/apis/apps/v1', plural: 'deployments' },
  longest: 40,

  ask: async (_around, order) => {
    const [namespaces, models] = await Promise.all([
      findNamespaces(),
      listed(
        `/apis/apps/v1/statefulsets?labelSelector=${encodeURIComponent(
          `${SERVICE_LABEL}=ai-models`
        )}`
      ),
    ]);
    const now = order ? read(order.object) : {};
    const there = (models ?? []).map(m => ({
      key: `${OWN}${m.metadata.namespace}/${m.metadata.name}`,
      label: `${m.metadata.name}, in ${m.metadata.namespace}`,
      hint: modelIn(m).name,
    }));
    const gone = ownIn(now)
      .filter(({ key }) => !there.some(t => t.key === key))
      .map(({ key, name, namespace }) => ({
        key,
        label: `${name}, in ${namespace}`,
        hint: 'Not there any more.',
      }));
    const all = [...there, ...gone];
    const last = OUTSIDE[OUTSIDE.length - 1].id;
    return {
      fields: [
        ...(order
          ? []
          : [
              namespaceField(namespaces, 'Its key is kept here, so pick the one your app runs in.'),
            ]),
        ...all.map(
          (each, i): Field => ({
            type: 'switch',
            ...each,
            start: !order && all.length === 1,
            editable: true,
            problem: (value, form) =>
              value &&
              all
                .slice(0, i)
                .some(
                  other => form[other.key] && other.key.split('/')[1] === each.key.split('/')[1]
                )
                ? 'There is one with this name in it already. A gateway tells them apart by name.'
                : null,
          })
        ),
        ...OUTSIDE.flatMap(({ id, name, keys }): Field[] => [
          {
            type: 'switch',
            key: id,
            label: `Models of ${name}`,
            hint: 'With your own account there, which pays for what is used.',
            editable: true,
            problem: (_value, form) =>
              id === last && !ownIn(form).length && !outsideIn(form).length
                ? all.length
                  ? 'Switch on at least one of them.'
                  : 'Switch on at least one of them, or order an AI Model first.'
                : null,
          },
          {
            type: 'text',
            key: keyField(id),
            label: `Your ${name} key`,
            secret: true,
            optional: !!now[id],
            editable: true,
            start: '',
            hint: now[id]
              ? 'Leave it empty to keep the one it has.'
              : `You make one at ${keys}. It is kept in a Secret, and apps never see it.`,
            when: form => !!form[id],
            problem: value => (/\s/.test(value.trim()) ? 'A key has no spaces in it.' : null),
          },
        ]),
      ],
      notes: form => [
        ...(order
          ? [
              'The one there now goes only once the new one answers, so apps notice nothing. Its key stays the same.',
            ]
          : ['It takes very little: about 0.1 GB of memory.']),
        ...(outsideIn(form).length
          ? [
              'What apps send to an outside provider leaves your servers.',
              'Everybody with the key of this gateway can use your account there, so set a limit on spending with the provider.',
            ]
          : []),
      ],
    };
  },

  object: form => ({
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { labels: podLabels(form.name, ID) },
    spec: {
      replicas: 1,
      selector: { matchLabels: podLabels(form.name, ID) },
      // The old one goes only when the new one answers.
      strategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } },
      template: {
        metadata: { labels: podLabels(form.name, ID) },
        spec: {
          automountServiceAccountToken: false,
          securityContext: locked.pod,
          containers: [
            {
              name: 'gateway',
              image: IMAGE,
              args: ['--config', JSON.stringify(settingsOf(form))],
              env: [
                {
                  name: 'GATEWAY_KEY',
                  valueFrom: { secretKeyRef: { name: loginOf(form.name), key: 'key' } },
                },
              ],
              envFrom: [{ secretRef: { name: providersOf(form.name) } }],
              ports: [{ name: 'http', containerPort: GATEWAY_PORT }],
              resources: {
                requests: { cpu: '50m', memory: '64Mi' },
                limits: { memory: '256Mi' },
              },
              readinessProbe: { httpGet: { path: '/healthz/ready', port: HEALTH_PORT } },
              securityContext: locked.container,
              terminationMessagePolicy: 'FallbackToLogsOnError',
            },
          ],
        },
      },
    },
  }),
  along: (form, before) => {
    const keys = OUTSIDE.filter(({ id }) => form[id] && typed(form, id)).map(({ id, keyName }) => [
      keyName,
      typed(form, id),
    ]);
    const providers = {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: meta(form, '-providers'),
      stringData: Object.fromEntries(keys),
    };
    if (before) {
      const dropped = OUTSIDE.filter(({ id }) => before[id] && !form[id]);
      return keys.length || dropped.length
        ? [
            {
              ...providers,
              ...(dropped.length && {
                data: Object.fromEntries(dropped.map(({ keyName }) => [keyName, null])),
              }),
            },
          ]
        : [];
    }
    return [
      {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: meta(form, '-login'),
        type: 'Opaque',
        stringData: { key: newPassword() },
      },
      { ...providers, type: 'Opaque' },
      {
        apiVersion: 'v1',
        kind: 'Service',
        metadata: meta(form),
        spec: {
          selector: podLabels(form.name, ID),
          ports: [{ name: 'http', port: GATEWAY_PORT, targetPort: 'http' }],
        },
      },
    ];
  },
  change: (object, form, before) => {
    const next = JSON.stringify(settingsOf(form));
    const container = containerOf(object);
    if (next !== JSON.stringify(settingsOf(before))) {
      const { args } = container;
      args[args.indexOf('--config') + 1] = next;
    }
    if (OUTSIDE.some(({ id }) => form[id] && typed(form, id))) {
      const { metadata } = object.spec.template;
      metadata.annotations = {
        ...metadata.annotations,
        [KEYS_CHANGED]: new Date().toISOString(),
      };
    }
  },
  read,
  describe: object => {
    const { own, outside } = modelsIn(object);
    const {
      replicas: all = 0,
      updatedReplicas = 0,
      availableReplicas = 0,
      observedGeneration,
      conditions = [],
    } = object.status ?? {};
    // While a change is being put in place, the old copy still answers.
    const isNewest = updatedReplicas === all && observedGeneration === object.metadata.generation;
    const isStuck = conditions.some(
      (c: any) => c.type === 'Progressing' && c.reason === 'ProgressDeadlineExceeded'
    );
    return {
      detail: [...own, ...outside.map(({ name }) => name)].join(', ') || 'Nothing',
      state:
        object.spec.replicas === 0
          ? { state: 'suspended', label: 'Switched off' }
          : isStuck
          ? { state: 'failed', label: 'Not working', message: 'It does not get started.' }
          : availableReplicas > 0 && isNewest
          ? { state: 'ready', label: 'Ready' }
          : { state: 'reconciling', label: 'Starting' },
    };
  },
  whyNotYet: async order => {
    const pods = await podsIn(order);
    return whyStopped(pods) ?? waitingFor(pods);
  },
  deleting: () =>
    'Its key is deleted with it, and apps that use it get no more answers. The models themselves stay.',
};
