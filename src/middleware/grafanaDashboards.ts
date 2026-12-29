/**
 * Dashboards of an app. An order is a ConfigMap with the dashboard in it. The
 * helper beside Grafana, which EvoCloud's setup switches on, watches for its label
 * and loads it.
 */
import { Form } from '../clouds/types';
import { findNamespaces } from '../k8s/room';
import { Checked, FoundPrograms } from '../k8s/servicePrograms';
import { dashboardOf, uidOf } from './dashboard';
import { listed, namespaceField, PICK_ONE, picked } from './shared';
import { Middleware } from './types';

const ID = 'grafana-dashboard';

/** What it shows: `Deployment/web`, or nothing for all of a namespace. */
const WATCHES = 'evocloud.dev/watches';

const NEEDS: Checked = {
  id: ID,
  name: 'Grafana dashboards',
  // Grafana has no kind of its own here, so its Deployment alone tells.
  path: '/api/v1/configmaps',
  program: {
    name: 'Grafana',
    docs: 'https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack',
    image: /(^|\/)grafana\/grafana(-oss|-enterprise)?([:@]|$)/,
    serves: () => () => true,
    // As EvoCloud installs it, kubeapp-promstack in evocloud-paas, but for its
    // address, its certificate and the password, which is made up instead.
    chart: {
      name: 'kube-promstack-operator',
      namespace: 'monitoring',
      url: 'oci://ghcr.io/prometheus-community/charts/kube-prometheus-stack',
      version: '93.*',
      values: { grafana: { enabled: true, forceDeployDashboards: true } },
    },
  },
};

export interface Loader {
  label: string;
  value: string;
  looksIn: (namespace: string) => boolean;
}

/** What loads dashboards into Grafana. Null when nothing does. */
export function loaderOf(found: FoundPrograms): Loader | null {
  const { deployment } = found.programs[ID];
  const helper = deployment?.spec.template.spec.containers.find((c: any) =>
    /sc-dashboards?$/.test(c.name)
  );
  if (!helper) {
    return null;
  }
  const env = (name: string) => helper.env?.find((e: any) => e.name === name)?.value;
  const where: string = env('NAMESPACE') || deployment.metadata.namespace;
  return {
    label: env('LABEL') || 'grafana_dashboard',
    value: env('LABEL_VALUE') || '1',
    looksIn: namespace => where === 'ALL' || where.split(/\s*,\s*/).includes(namespace),
  };
}

/* ------------------------------------------------------------ what to watch */

/** Something that runs pods, told from the pods themselves so that nothing is missed. */
export function appsIn(pods: any[]): string[] {
  const apps = pods
    .filter(({ metadata }) => !metadata.namespace.startsWith('kube-'))
    .flatMap(({ metadata }) => {
      const owner = metadata.ownerReferences?.[0];
      if (!owner) {
        return [`${metadata.namespace}/Pod/${metadata.name}`];
      }
      if (owner.kind === 'Job' || owner.kind === 'Node') {
        return [];
      }
      const hash = metadata.labels?.['pod-template-hash'];
      return owner.kind === 'ReplicaSet' && hash
        ? [`${metadata.namespace}/Deployment/${owner.name.replace(new RegExp(`-${hash}$`), '')}`]
        : [`${metadata.namespace}/${owner.kind}/${owner.name}`];
    });
  return [...new Set(apps)].sort((a, b) => a.localeCompare(b));
}

const parts = (watch: string) => {
  const [namespace, kind = '', name = ''] = watch.split('/');
  return { namespace, kind, name };
};

/** The form's own answers, or the two asked of who may not list pods. */
const watchOf = ({ watch, namespace, app }: Form): string =>
  watch ?? (app?.trim() ? `${namespace}/App/${app.trim()}` : `${namespace}/`);

const labelOf = (watch: string) => {
  const { namespace, kind, name } = parts(watch);
  return name ? `${name} in ${namespace} (${kind})` : `Everything in ${namespace}`;
};

const fileOf = (form: Form) => {
  const { namespace, kind, name } = parts(watchOf(form));
  const uid = uidOf(namespace, form.name);
  return {
    // All of them end up in one folder, so the file has to be the only one called so.
    [`${uid}.json`]: JSON.stringify(
      dashboardOf({ uid, title: `${form.name} (${namespace})`, namespace, kind, name }),
      null,
      2
    ),
  };
};

const watchesOf = (form: Form) => {
  const { kind, name } = parts(watchOf(form));
  return name ? `${kind}/${name}` : '';
};

export const GRAFANA_DASHBOARDS: Middleware = {
  id: ID,
  name: 'Grafana dashboard',
  needs: NEEDS,
  api: { group: '', base: '/api/v1', plural: 'configmaps' },
  suffix: '-dashboard',
  longest: 40,
  nameHint: 'The title it has in Grafana.',

  ask: async ({ programs }, order) => {
    const loader = programs && loaderOf(programs);
    const looksIn = (namespace: string) => !loader || loader.looksIn(namespace);
    const pods = await listed('/api/v1/pods');
    const now = order && `${order.namespace}/${order.object.metadata.annotations?.[WATCHES] ?? ''}`;
    const apps = pods && appsIn(pods).filter(app => looksIn(parts(app).namespace));
    const namespaces = [...new Set(apps?.map(app => parts(app).namespace))];
    // One that is there cannot move: its ConfigMap is in the namespace it watches.
    const all = [...namespaces.map(namespace => `${namespace}/`), ...(apps ?? [])]
      .concat(now ?? [])
      .filter(watch => !order || parts(watch).namespace === order.namespace);
    return {
      fields: apps
        ? [
            {
              type: 'choice',
              key: 'watch',
              label: 'What to show',
              editable: true,
              hint: 'What runs on this cluster right now. Databases ordered here are among them.',
              start: '',
              choices: [
                PICK_ONE,
                ...[...new Set(all)]
                  .sort((a, b) => a.localeCompare(b))
                  .map(value => ({ value, label: labelOf(value) })),
              ],
              problem: picked,
            },
          ]
        : [
            namespaceField(await findNamespaces(), 'The one your app is in.'),
            {
              type: 'text',
              key: 'app',
              label: 'App',
              optional: true,
              editable: true,
              hint: 'What its Deployment is called. Leave it empty for everything in the namespace.',
              start: '',
            },
          ],
      notes: () => [
        'It shows processor, memory, network, disks and restarts of each copy.',
        ...(order
          ? ['Grafana shows the change after about a minute.']
          : ['Everybody who can sign in to Grafana can see it.']),
      ],
    };
  },

  namespaceOf: form => parts(watchOf(form)).namespace,
  object: form => ({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      labels: { grafana_dashboard: '1' },
      annotations: { [WATCHES]: watchesOf(form) },
    },
    data: fileOf(form),
  }),
  change: (object, form) => {
    object.metadata.annotations[WATCHES] = watchesOf(form);
    object.data = fileOf(form);
  },
  read: ({ metadata }) => {
    const watches: string = metadata.annotations?.[WATCHES] ?? '';
    return { watch: `${metadata.namespace}/${watches}`, app: watches.split('/')[1] ?? '' };
  },
  describe: ({ metadata }, { programs }) => {
    const watches: string = metadata.annotations?.[WATCHES] ?? '';
    const { state, deployment } = programs?.programs[ID] ?? {};
    const loader = programs && loaderOf(programs);
    const isLoaded =
      loader?.looksIn(metadata.namespace) && metadata.labels[loader.label] === loader.value;
    // Without its Deployment there is no telling.
    const isMissed = state === 'missing' || (!!deployment && !isLoaded);
    return {
      detail: watches.split('/')[1] ?? 'Everything in it',
      state: isMissed
        ? { state: 'failed', label: 'Not loaded', message: 'Grafana does not look for it here.' }
        : {
            state: 'ready',
            label: 'Sent to Grafana',
            message: 'Grafana loads new dashboards after about a minute.',
          },
    };
  },
  deleting: () => 'Only the dashboard is deleted. The app and the numbers about it stay.',
};

/* ------------------------------------------------------------ where Grafana is */

export interface GrafanaAt {
  /** Such as https://grafana.company.com, or null when it has no address. */
  url: string | null;
  /** A command that opens it on somebody's own computer. */
  command: string | null;
}

/** The port that command uses. Not 3000, which Headlamp may have. */
export const LOCAL = 3300;

export async function findGrafana(found: FoundPrograms): Promise<GrafanaAt> {
  const { deployment } = found.programs[ID];
  if (!deployment) {
    return { url: null, command: null };
  }
  const { namespace } = deployment.metadata;
  const labels = deployment.spec.template.metadata.labels ?? {};
  const [services, routes, ingresses] = await Promise.all([
    listed(`/api/v1/namespaces/${namespace}/services`),
    listed('/apis/gateway.networking.k8s.io/v1/httproutes'),
    listed('/apis/networking.k8s.io/v1/ingresses'),
  ]);
  const service = services?.find(
    ({ spec }) =>
      spec.selector &&
      spec.clusterIP !== 'None' &&
      Object.entries(spec.selector).every(([key, value]) => labels[key] === value)
  );
  if (!service) {
    return { url: null, command: null };
  }
  const { name } = service.metadata;
  const route = routes?.find(({ metadata, spec }) =>
    spec.rules?.some((rule: any) =>
      rule.backendRefs?.some(
        (ref: any) => ref.name === name && (ref.namespace ?? metadata.namespace) === namespace
      )
    )
  );
  const ingress = ingresses?.find(
    ({ metadata, spec }) =>
      metadata.namespace === namespace &&
      spec.rules?.some((rule: any) =>
        rule.http?.paths?.some((p: any) => p.backend?.service?.name === name)
      )
  );
  const host = route?.spec.hostnames?.[0] ?? ingress?.spec.rules[0].host;
  const isPlain = !route && ingress && !ingress.spec.tls?.length;
  return {
    url: host ? `${isPlain ? 'http' : 'https'}://${host}` : null,
    command: `kubectl port-forward -n ${namespace} service/${name} ${LOCAL}:${service.spec.ports[0].port}`,
  };
}

/** The address of a dashboard, behind that of Grafana. */
export const dashboardPath = (namespace: string, name: string) => `/d/${uidOf(namespace, name)}`;
