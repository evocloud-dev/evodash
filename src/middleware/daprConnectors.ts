/**
 * Dapr connectors: they link an app to a service ordered on PaaS Services.
 *
 * An order is one Component. It only names the Secret with the login, which Dapr
 * reads itself, so no password passes through here. A Component and the Secret
 * have to be in the namespace of the app, so it goes where the service is.
 */
import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/lib/k8s/crd';
import { Form } from '../clouds/types';
import { ServiceOrder } from '../k8s/serviceOrders';
import { Checked } from '../k8s/servicePrograms';
import { SERVICES } from '../services';
import { PICK_ONE, picked } from './shared';
import { Middleware } from './types';

const ID = 'dapr-connectors';
const BASE = '/apis/dapr.io/v1alpha1';

/** The service it links to: `postgresql/orders`. Its namespace is the connector's. */
const LINKS = 'evocloud.dev/links-to';

export const DaprComponent = makeCustomResourceClass({
  apiInfo: [{ group: 'dapr.io', version: 'v1alpha1' }],
  kind: 'Component',
  pluralName: 'components',
  singularName: 'component',
  isNamespaced: true,
});

const NEEDS: Checked = {
  id: ID,
  name: 'Dapr connectors',
  path: `${BASE}/components`,
  program: {
    name: 'Dapr',
    docs: 'https://docs.dapr.io/operations/hosting/kubernetes/',
    image: /(^|\/)(dapr|daprio)\/(operator|dapr)([:@]|$)/,
    serves: () => () => true,
    // As EvoCloud installs it, kubeapp-dapr in evocloud-paas, but without
    // three copies of every part, so that it fits on a small cluster.
    chart: {
      name: 'dapr-operator',
      chart: 'dapr',
      namespace: 'dapr-system',
      url: 'https://dapr.github.io/helm-charts',
      version: '1.19.*',
      values: {},
    },
  },
};

/** What an app does with it through Dapr. */
export type Use = 'state' | 'pubsub';

export const USES: Record<Use, { label: string; detail: string }> = {
  state: { label: 'Keep data', detail: 'Your app saves things and finds them again.' },
  pubsub: { label: 'Send messages', detail: 'Your app tells other apps that something happened.' },
};

type Setting = { value: string } | { secret: string };

interface Link {
  type: string;
  version: string;
  settings: (name: string, namespace: string) => Record<string, Setting>;
}

const redis = (hostOf: (name: string) => string): Partial<Record<Use, Link>> => {
  const settings: Link['settings'] = (name, namespace) => ({
    redisHost: { value: `${hostOf(name)}.${namespace}.svc:6379` },
    redisPassword: { secret: 'password' },
  });
  return {
    state: { type: 'state.redis', version: 'v1', settings },
    pubsub: { type: 'pubsub.redis', version: 'v1', settings },
  };
};

/** How Dapr links to each service it can use, by the id of the service. */
export const LINKED: Record<string, Partial<Record<Use, Link>>> = {
  postgresql: {
    state: {
      type: 'state.postgresql',
      version: 'v2',
      settings: () => ({ connectionString: { secret: 'uri' } }),
    },
  },
  redis: redis(name => `${name}-master`),
  dragonfly: redis(name => name),
  rabbitmq: {
    pubsub: {
      type: 'pubsub.rabbitmq',
      version: 'v1',
      settings: () => ({
        connectionString: { secret: 'connection_string' },
        // Left alone, Dapr keeps messages in memory and drops the queue of an app
        // that is away for a moment.
        durable: { value: 'true' },
        deletedWhenUnused: { value: 'false' },
        deliveryMode: { value: '2' },
      }),
    },
  },
  kafka: {
    pubsub: {
      type: 'pubsub.kafka',
      version: 'v1',
      settings: (name, namespace) => ({
        brokers: { value: `${name}-kafka-bootstrap.${namespace}.svc:9092` },
        // Kafka 4 no longer answers to what Dapr would speak by itself.
        version: { value: '2.8.0' },
        authType: { value: 'password' },
        saslMechanism: { value: 'SHA-512' },
        saslUsername: { value: `${name}-user` },
        saslPassword: { secret: 'password' },
        disableTls: { value: 'true' },
      }),
    },
  },
};

export const canLink = ({ service }: ServiceOrder) => service.id in LINKED;

const parts = (target: string) => {
  const [service = '', namespace = '', name = ''] = String(target ?? '').split('/');
  return { service, namespace, name };
};

const usesOf = (target: string) => Object.keys(LINKED[parts(target).service] ?? {}) as Use[];

/** Asked only of a service that can be used both ways. */
const useOf = (form: Form): Use => {
  const uses = usesOf(form.target);
  return uses.length === 1 ? uses[0] : form.use;
};

const appsOf = (text: unknown): string[] => [
  ...new Set(
    String(text ?? '')
      .split(/[\s,]+/)
      .filter(Boolean)
  ),
];

function specOf(form: Form) {
  const { service, namespace, name } = parts(form.target);
  const link = LINKED[service]?.[useOf(form)];
  if (!link) {
    return { type: '', version: '', metadata: [] };
  }
  const login = SERVICES.find(s => s.id === service)!.login(name);
  return {
    type: link.type,
    version: link.version,
    metadata: Object.entries(link.settings(name, namespace)).map(([called, setting]) => ({
      name: called,
      ...('secret' in setting
        ? { secretKeyRef: { name: login, key: setting.secret } }
        : { value: setting.value }),
    })),
  };
}

const linkTo = ({ target }: Form) => {
  const { service, name } = parts(target);
  return `${service}/${name}`;
};

const linkedBy = (object: any) => {
  const [service = '', name = ''] = (object.metadata.annotations?.[LINKS] ?? '').split('/');
  return { service, name, target: `${service}/${object.metadata.namespace}/${name}` };
};

export const DAPR_CONNECTORS: Middleware = {
  id: ID,
  name: 'Dapr connector',
  needs: NEEDS,
  api: { group: 'dapr.io', base: BASE, plural: 'components' },
  longest: 50,
  nameHint: 'Your app asks Dapr for it by this name.',

  ask: async ({ services }, order) => {
    const targets = (services ?? [])
      .filter(s => canLink(s) && (!order || s.namespace === order.namespace))
      .map(s => ({
        value: s.key,
        label: `${s.name}, ${s.service.name} in ${s.namespace}`,
      }));
    const now = order && linkedBy(order.object).target;
    return {
      fields: [
        {
          type: 'choice',
          key: 'target',
          label: 'Link to',
          editable: true,
          hint: 'What you ordered on PaaS Services. Your app has to be in the same namespace.',
          start: targets.length === 1 ? targets[0].value : '',
          choices: [
            ...(targets.length === 1 ? [] : [PICK_ONE]),
            ...targets,
            ...(now && !targets.some(t => t.value === now)
              ? [{ value: now, label: `${parts(now).name} (not there any more)` }]
              : []),
          ],
          problem: value =>
            value && !targets.some(t => t.value === value)
              ? 'This one is not there any more. Pick another one.'
              : picked(value),
        },
        {
          type: 'choice',
          key: 'use',
          label: 'Use it to',
          cards: true,
          editable: true,
          choices: Object.entries(USES).map(([value, { label, detail }]) => ({
            value,
            label,
            detail,
          })),
          when: form => usesOf(form.target).length > 1,
        },
        {
          type: 'text',
          key: 'apps',
          label: 'Only for these apps',
          optional: true,
          editable: true,
          placeholder: 'shop, billing',
          hint: 'Their Dapr app ids, with a comma between them. Empty means every app in the namespace that uses Dapr.',
          start: '',
          problem: value => {
            const wrong = appsOf(value).find(app => !/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(app));
            return wrong ? `“${wrong}” cannot be an app id.` : null;
          },
        },
      ],
      notes: () => [
        'Your app never sees the password: Dapr signs in for it.',
        'Apps that run already have to be restarted to notice it.',
      ],
    };
  },

  namespaceOf: ({ target }) => parts(target).namespace,
  object: form => ({
    apiVersion: 'dapr.io/v1alpha1',
    kind: 'Component',
    metadata: { annotations: { [LINKS]: linkTo(form) } },
    spec: specOf(form),
    auth: { secretStore: 'kubernetes' },
    ...(appsOf(form.apps).length && { scopes: appsOf(form.apps) }),
  }),
  change: (object, form, before) => {
    if (form.target !== before.target || useOf(form) !== useOf(before)) {
      object.spec = { ...object.spec, ...specOf(form) };
      object.metadata.annotations[LINKS] = linkTo(form);
    }
    if (form.apps !== before.apps) {
      const apps = appsOf(form.apps);
      delete object.scopes;
      if (apps.length) {
        object.scopes = apps;
      }
    }
  },
  read: object => ({
    target: linkedBy(object).target,
    use: object.spec.type.split('.')[0],
    apps: (object.scopes ?? []).join(', '),
  }),
  // Dapr says nothing about a connector, so it is as well as what it links to.
  describe: (object, { services }) => {
    const { name, target } = linkedBy(object);
    const service = services?.find(s => s.key === target);
    return {
      detail: name || object.spec.type,
      state: !services
        ? { state: 'unknown', label: 'Checking' }
        : !service
        ? { state: 'failed', label: 'Not linked', message: `${name} is not there any more.` }
        : service.state.state === 'ready'
        ? { state: 'ready', label: 'Ready' }
        : {
            state: service.state.state === 'failed' ? 'failed' : 'reconciling',
            label: service.state.state === 'failed' ? 'Not working' : 'Waiting',
            message: `${name} is not ready: ${service.state.message ?? service.state.label}`,
          },
    };
  },
  deleting: ({ object }) =>
    `Apps that use it lose their link to ${linkedBy(object).name}. What is in there stays.`,
};

/** How an app uses it, for the panel. */
export const useIn = ({ spec }: any): Use => spec.type.split('.')[0];
