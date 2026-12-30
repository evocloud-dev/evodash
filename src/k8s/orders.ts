/**
 * Self-Checkout orders: placing, reading, approving, changing and deleting one.
 *
 * An order is a Terraform object of tofu-controller, which runs one of
 * EvoCloud's own modules (github.com/evocloud-dev/evocloud-tf-modules). What can
 * be ordered, and the values each module wants, is in src/clouds. Nothing is kept
 * anywhere else, so the cluster's own permissions decide who may order and who
 * may approve: ordering is `create` on Terraform objects, approving is `patch`.
 *
 * Orders are written without `approvePlan`. The controller then works out what
 * it would do, notes it in `status.plan.pending` and stops until somebody
 * writes that name into `approvePlan`. This is what makes an order wait. The
 * name depends on the version of the modules alone, so an approval left on an
 * order would cover any later change to it: changing one takes it off.
 *
 * The answers to the form are kept with the order, to show and to change it.
 * They are believed only while they still give the values the order holds.
 *
 * A cloud can have several accounts, each with its key in a Secret of its own.
 * Which one an order is on is told by the Secret it runs with, and never changes:
 * with another key the controller would lose what it made.
 *
 * An order that fails is tried `ATTEMPTS` times and then left alone, until
 * somebody retries it. The controller counts, in `status.reconciliationFailures`,
 * and starts over whenever the order is changed.
 */
import { patch, post, put, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/lib/k8s/crd';
import { PROVIDERS } from '../clouds';
import { accountIn, factsOf, orderName, secretOf } from '../clouds/form';
import { Form, Provider, RefField, Resource, Result } from '../clouds/types';
import { readiness, ReadyState } from './conditions';

const GROUP = 'infra.contrib.fluxcd.io';
const API = `/apis/${GROUP}/v1alpha2`;

export const Terraform = makeCustomResourceClass({
  apiInfo: [{ group: GROUP, version: 'v1alpha2' }],
  kind: 'Terraform',
  pluralName: 'terraforms',
  singularName: 'terraform',
  isNamespaced: true,
});

/** Marks what was ordered here, among whatever else Terraform objects do. */
export const PRODUCT_LABEL = 'evocloud.dev/self-checkout';
export const CLOUD_LABEL = 'evocloud.dev/cloud';
export const ORDERED_BY = 'evocloud.dev/ordered-by';
const APPROVED_BY = 'evocloud.dev/approved-by';
export const PURPOSE = 'evocloud.dev/purpose';
export const ANSWERS = 'evocloud.dev/answers';

/** How often an order is tried before the controller leaves it alone. */
export const ATTEMPTS = 3;

/* --------------------------------------------------------------- the order */

/** Where a cloud's modules are, as Flux fetched them. */
export interface Modules {
  kind: 'OCIRepository' | 'GitRepository';
  name: string;
  namespace: string;
  /** What goes before a module's own folder. */
  path: string;
}

export function orderOf(
  provider: Provider,
  resource: Resource,
  form: Form,
  modules: Modules,
  orderedBy: string | null,
  account = ''
) {
  const name = orderName(provider, resource, form.name, account);
  return {
    apiVersion: `${GROUP}/v1alpha2`,
    kind: 'Terraform',
    metadata: {
      name,
      // Beside the modules and the key: the controller refuses to reach across
      // namespaces unless it was set up to.
      namespace: modules.namespace,
      labels: { [PRODUCT_LABEL]: resource.id, [CLOUD_LABEL]: provider.id },
      annotations: {
        ...notes(form),
        ...(orderedBy && { [ORDERED_BY]: orderedBy }),
      },
    },
    spec: {
      path: modules.path + resource.module,
      sourceRef: { kind: modules.kind, name: modules.name },
      values: resource.values(form),
      // No `approvePlan`: see the top of this file.
      storeReadablePlan: 'human',
      interval: '30m',
      retryInterval: '1m',
      // Without this it would try again every minute for ever.
      remediation: { retries: ATTEMPTS },
      destroyResourcesOnDeletion: true,
      writeOutputsToSecret: { name: `${name}-outputs` },
      runnerPodTemplate: { spec: provider.key.runner(secretOf(provider, account)) },
    },
  };
}

/** What is kept with an order: the answers, and what it is for. */
export function notes(form: Form): Record<string, string> {
  const { purpose, ...answers } = form;
  return {
    [ANSWERS]: JSON.stringify(answers),
    ...(purpose?.trim() && { [PURPOSE]: purpose.trim() }),
  };
}

/* ---------------------------------------------------------- reading orders */

export type OrderState = 'approval' | 'working' | 'ready' | 'failed' | 'removing';

export interface Order {
  key: string;
  name: string;
  namespace: string;
  /** What was ordered, as the person named it. */
  title: string;
  provider: Provider;
  /** The id of the account it is on. */
  account: string;
  resource: Resource;
  /** Null when the order was changed somewhere else, so the answers no longer hold. */
  form: Form | null;
  facts: { k: string; v: string }[];
  state: OrderState;
  /** In a few words, for the list. */
  label: string;
  /** The controller's own words, where they explain something. */
  message: string | null;
  /** The plan waiting for a yes. */
  plan: string | null;
  /** How often it failed since it last worked or was changed. */
  failures: number;
  /** How often it may, or null when it is tried for ever. */
  limit: number | null;
  /** It failed too often, and is left alone until somebody retries it. */
  stopped: boolean;
  /**
   * The lock a try that was cut off left behind. Every later one fails on it.
   * Never that of a try going on: the controller notes only what stood in its way.
   * Null as well once the order says to take it away, which the next try does.
   */
  lock: string | null;
  /** It was made once, so a plan now is a change to it. */
  exists: boolean;
  /** Never approved, so there is nothing at the provider. */
  untouched: boolean;
  orderedBy: string | null;
  approvedBy: string | null;
  purpose: string | null;
  created: string;
  /** As shown, so that nothing is approved or changed that was not on screen. */
  json: any;
}

function triesOf(json: any): Pick<Order, 'failures' | 'limit' | 'stopped' | 'lock'> {
  const { observedGeneration, reconciliationFailures, lock } = json.status ?? {};
  const retries = json.spec?.remediation?.retries;
  const limit = retries >= 0 ? retries : null;
  if (observedGeneration > 0 && observedGeneration !== json.metadata.generation) {
    // Changed since: what is counted is about to start over.
    return { failures: 0, limit, stopped: false, lock: null };
  }
  const failures = reconciliationFailures ?? 0;
  const stopped = limit !== null && failures > 0 && failures >= limit;
  const { forceUnlock, lockIdentifier } = json.spec?.tfstate ?? {};
  const isHandled =
    forceUnlock === 'auto' || (forceUnlock === 'yes' && lockIdentifier === lock?.pending);
  return { failures, limit, stopped, lock: (!isHandled && lock?.pending) || null };
}

function stateOf(json: any): Pick<Order, 'state' | 'label' | 'message' | 'plan'> {
  const { generation } = json.metadata;
  const { observedGeneration, lastPlannedGeneration, plan = {} } = json.status ?? {};
  const { failures, limit, stopped } = triesOf(json);
  const ready = readiness(json);
  const pending: string = plan.pending || '';
  const approved: string = json.spec?.approvePlan || '';
  const isApproved = approved === 'auto' || (!!approved && pending.startsWith(approved));
  const none = { message: null, plan: null };

  if (json.metadata.deletionTimestamp) {
    return {
      state: 'removing',
      label: 'Being deleted',
      message: ready.message ?? null,
      plan: null,
    };
  }
  // The plan is of the order as it was before a change: not one to say yes to.
  const isOldPlan = !!lastPlannedGeneration && lastPlannedGeneration !== generation;
  if (pending && !isApproved && !isOldPlan) {
    // Applied before: this is a change to something that already runs.
    const label = plan.lastApplied ? 'Change needs approval' : 'Needs approval';
    return { state: 'approval', label, message: null, plan: pending };
  }
  const isStale = observedGeneration > 0 && observedGeneration !== generation;
  if (stopped) {
    // Told by the count: on giving up, the controller leaves `Ready` saying that
    // it is at work, and drops the reason with it.
    const message = ready.state === 'failed' ? ready.message ?? null : null;
    const label = `Stopped after ${failures} ${failures === 1 ? 'try' : 'tries'}`;
    return { state: 'failed', label, message, plan: null };
  }
  const ofLimit = limit === null ? '' : ` of ${limit}`;
  if (ready.state === 'failed' && !isStale) {
    const label = failures ? `Failed, try ${failures}${ofLimit}` : 'Failed';
    return { state: 'failed', label, message: ready.message ?? null, plan: null };
  }
  if (ready.state === 'ready' && !isStale && !pending) {
    return { state: 'ready', label: 'Ready', ...none };
  }
  if (failures) {
    return { state: 'working', label: `On try ${failures + 1}${ofLimit}`, ...none };
  }
  return { state: 'working', label: approved ? 'Provisioning' : 'Work in progress', ...none };
}

/** "system:serviceaccount:kube-system:headlamp" is a mouthful for a table. */
export const shortUser = (user: string) =>
  user.replace(/^system:serviceaccount:([^:]+):(.+)$/, '$2 ($1)');

function same(a: any, b: any): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  const keys = Object.keys(a);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(b).length &&
    keys.every(key => key in b && same(a[key], b[key]))
  );
}

/** The answers on an order, if they are still what it says. */
function answersOf(json: any, resource: Resource): Form | null {
  try {
    const form = JSON.parse(json.metadata.annotations[ANSWERS]);
    return same(resource.values(form), json.spec.values) &&
      String(json.spec.path).split('/').pop() === resource.module
      ? { ...form, purpose: json.metadata.annotations[PURPOSE] ?? '' }
      : null;
  } catch {
    return null;
  }
}

/** The account whose key an order runs with. */
function accountOf(json: any, provider: Provider): string {
  const { envFrom = [], env = [] } = json.spec?.runnerPodTemplate?.spec ?? {};
  const names = [
    ...envFrom.map((e: any) => e.secretRef?.name),
    ...env.map((e: any) => e.valueFrom?.secretKeyRef?.name),
  ];
  return names.map(name => name && accountIn(provider, name)).find(Boolean) ?? '';
}

/**
 * What the cluster answered to a change, in place of the older one in the list.
 * The list learns of it later, and until then it would still ask for a yes that
 * was given.
 */
export const newestOf = (listed: any[], written: any[]): any[] =>
  listed.map(
    json =>
      written.find(
        ({ metadata }) =>
          metadata.uid === json.metadata.uid &&
          Number(metadata.resourceVersion) > Number(json.metadata.resourceVersion)
      ) ?? json
  );

export function ordersOf(terraforms: any[], providers: Provider[] = PROVIDERS): Order[] {
  return terraforms
    .flatMap(json => {
      const { name, namespace, labels = {}, annotations = {}, creationTimestamp } = json.metadata;
      const provider = providers.find(p => p.id === labels[CLOUD_LABEL]);
      const resource = provider?.resources.find(r => r.id === labels[PRODUCT_LABEL]);
      if (!provider || !resource) {
        return [];
      }
      const form = answersOf(json, resource);
      const account = accountOf(json, provider);
      return [
        {
          key: `${namespace}/${name}`,
          name,
          namespace,
          title: String(name).replace(orderName(provider, resource, '', account), ''),
          provider,
          account,
          resource,
          form,
          facts: form ? factsOf(resource, form) : [],
          ...stateOf(json),
          ...triesOf(json),
          exists: !!json.status?.plan?.lastApplied,
          untouched:
            !json.spec?.approvePlan &&
            !json.status?.plan?.lastApplied &&
            !(APPROVED_BY in annotations),
          orderedBy: annotations[ORDERED_BY] ? shortUser(annotations[ORDERED_BY]) : null,
          approvedBy: annotations[APPROVED_BY] ? shortUser(annotations[APPROVED_BY]) : null,
          purpose: annotations[PURPOSE] ?? null,
          created: creationTimestamp,
          json,
        },
      ];
    })
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));
}

/** Orders that were made from this one, and break without it. */
export const usersOf = (order: Order, orders: Order[]): Order[] =>
  orders.filter(
    other =>
      other.namespace === order.namespace &&
      other.form &&
      other.resource.fields.some(
        field => field.type === 'ref' && other.form![field.key]?.from === order.name
      )
  );

/** How an order looks beside the plugin's other states. */
export const ORDER_TONE: Record<OrderState, ReadyState> = {
  approval: 'suspended',
  working: 'reconciling',
  ready: 'ready',
  failed: 'failed',
  removing: 'unknown',
};

/* ------------------------------------------------------- talking to the API */

const pathOf = (namespace: string, name = '') =>
  `${API}/namespaces/${namespace}/terraforms${name && `/${name}`}`;

/** The signed-in user, or null where the cluster will not say. */
export async function whoAmI(): Promise<string | null> {
  try {
    const review = await post('/apis/authentication.k8s.io/v1/selfsubjectreviews', {
      apiVersion: 'authentication.k8s.io/v1',
      kind: 'SelfSubjectReview',
    });
    return review?.status?.userInfo?.username ?? null;
  } catch {
    return null;
  }
}

export type Verb = 'create' | 'patch' | 'update' | 'delete';

/** Whether the signed-in user may do this to orders, or to the Secrets keys are in. */
export const may = (
  verb: Verb,
  namespace: string,
  what: 'terraforms' | 'secrets' = 'terraforms'
): Promise<boolean> => mayDo(verb, what === 'terraforms' ? GROUP : '', what, namespace);

export async function mayDo(
  verb: Verb,
  group: string,
  /** Or a part of one: `services/proxy`. */
  what: string,
  namespace: string
): Promise<boolean> {
  const [resource, subresource] = what.split('/');
  const review = await post('/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', {
    apiVersion: 'authorization.k8s.io/v1',
    kind: 'SelfSubjectAccessReview',
    spec: {
      resourceAttributes: { group, resource, ...(subresource && { subresource }), verb, namespace },
    },
  });
  return !!review?.status?.allowed;
}

/** Place an order. Resolves with its key. */
export async function place(
  provider: Provider,
  resource: Resource,
  form: Form,
  modules: Modules,
  account = ''
): Promise<string> {
  const order = orderOf(provider, resource, form, modules, await whoAmI(), account);
  await post(pathOf(modules.namespace), order);
  return `${modules.namespace}/${order.metadata.name}`;
}

/**
 * Say yes to the plan that was on screen.
 *
 * An order changed in the meantime would have a plan of the same name. The
 * version sent along makes the cluster refuse the approval then.
 */
export const approve = async (order: Order): Promise<any> =>
  patch(pathOf(order.namespace, order.name), {
    metadata: {
      resourceVersion: order.json.metadata.resourceVersion,
      // Written even when the cluster will not say who it was: that it was
      // approved at all is what tells whether something may exist by now.
      annotations: { [APPROVED_BY]: (await whoAmI()) ?? '' },
    },
    spec: { approvePlan: order.plan },
  });

/**
 * What has the controller start over, with all its tries.
 *
 * It does so only when the order changes, so the wait between two tries is
 * written another way: 60s is 1m. A lock is taken away by its own name, so one
 * that is held by then by something else stays.
 */
const freshStart = ({ json, lock }: Order) => ({
  retryInterval: json.spec.retryInterval === '1m' ? '60s' : '1m',
  remediation: { retries: ATTEMPTS },
  ...(lock && { tfstate: { ...json.spec.tfstate, forceUnlock: 'yes', lockIdentifier: lock } }),
});

/** Try a failed order again. One that was approved needs no new yes: it is the same order. */
export const retry = (order: Order): Promise<any> =>
  patch(pathOf(order.namespace, order.name), {
    metadata: { resourceVersion: order.json.metadata.resourceVersion },
    spec: freshStart(order),
  });

/**
 * Why an order failed last, for when it no longer says so itself. The cluster
 * forgets this after an hour or so.
 */
export async function lastFailure(order: Order): Promise<string | null> {
  try {
    const { uid } = order.json.metadata;
    const events = await request(
      `/api/v1/namespaces/${order.namespace}/events?fieldSelector=` +
        encodeURIComponent(`involvedObject.uid=${uid},type=Warning`)
    );
    const when = (e: any) => String(e.series?.lastObservedTime ?? e.lastTimestamp ?? e.eventTime);
    const [last] = [...(events?.items ?? [])].sort((a, b) => when(b).localeCompare(when(a)));
    return last?.message ?? null;
  } catch {
    return null;
  }
}

/**
 * Change an order. What it makes changes only after a new yes.
 *
 * Written whole rather than patched: a patch would leave behind the values that
 * the new answers no longer give.
 */
export function change(order: Order, form: Form): Promise<any> {
  const { json, resource } = order;
  const values = resource.values(form);
  const annotations = { ...json.metadata.annotations };
  delete annotations[PURPOSE];
  let spec = { ...json.spec, values };
  // A new note alone changes nothing at the provider and needs no new yes.
  if (!same(values, json.spec.values)) {
    spec = { ...spec, ...freshStart(order) };
    delete spec.approvePlan;
  }
  return put(pathOf(order.namespace, order.name), {
    ...json,
    metadata: { ...json.metadata, annotations: { ...annotations, ...notes(form) } },
    spec,
  });
}

/** Deleting an order deletes what it made, and the controller asks nobody first. */
export async function cancel(order: Order): Promise<unknown> {
  if (order.lock) {
    // Deleting needs the lock as well, and would wait for it for ever.
    await retry(order);
  }
  return remove(pathOf(order.namespace, order.name));
}

/* ------------------------------------------------------ what came out of it */

/** Everything the module handed back, which the controller leaves in a Secret. */
export async function outputsOf(order: Order): Promise<Record<string, string>> {
  const secret = await request(
    `/api/v1/namespaces/${order.namespace}/secrets/${order.name}-outputs`
  );
  return Object.fromEntries(
    Object.entries<string>(secret?.data ?? {}).map(([key, value]) => [
      key,
      new TextDecoder().decode(Uint8Array.from(atob(value), c => c.charCodeAt(0))),
    ])
  );
}

/** Text is stored as it is, anything else as JSON: a number, or a map by name. */
export function readOutput(raw: string): string {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object'
      ? Object.values(value)
          .flat()
          .filter(v => v !== null && v !== '')
          .join(', ')
      : String(value ?? '');
  } catch {
    return raw;
  }
}

export const resultOf = (outputs: Record<string, string>, result: Result): string =>
  readOutput(outputs[result.output] ?? '');

/** What a field takes from an order it can pick. Null when the order has it not (yet). */
export async function takeFrom(field: RefField, order: Order): Promise<Form | null> {
  const outputs = field.take.some(t => t.output) ? await outputsOf(order) : {};
  const taken: Form = { from: order.name, title: order.title };
  for (const { key, output, answer } of field.take) {
    const raw = output ? outputs[output] : order.form?.[answer!];
    if (raw === undefined || raw === '' || raw === 'null') {
      return null;
    }
    // A map stays as it is, for the module that takes it whole.
    taken[key] = String(raw).startsWith('{') ? String(raw) : readOutput(String(raw));
  }
  return taken;
}

/** What approving would do, in the words of the program that does it. */
export async function planText(order: Order): Promise<string | null> {
  try {
    const map = await request(
      `/api/v1/namespaces/${order.namespace}/configmaps/tfplan-default-${order.name}`
    );
    return map?.data?.tfplan ?? null;
  } catch {
    return null;
  }
}
