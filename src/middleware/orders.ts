/** Ordering, reading, changing and deleting anything on the Middleware and AI Plugins pages. */
import { patch, post, put, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { Form } from '../clouds/types';
import { mayDo, ORDERED_BY, PURPOSE, Verb, whoAmI } from '../k8s/orders';
import { SERVICE_LABEL } from '../k8s/serviceOrders';
import { without } from '../services/shared';
import { KubeObject } from '../services/types';
import { Around, Middleware, MiddlewareOrder } from './types';

export const pathOf = ({ api }: Middleware, namespace: string, name = '') =>
  `${api.base}/namespaces/${namespace}/${api.plural}${name && `/${name}`}`;

export const namespaceIn = (kind: Middleware, form: Form): string =>
  kind.namespaceOf?.(form) ?? form.namespace;

const noteOf = ({ purpose }: Form): Record<string, string> =>
  purpose?.trim() ? { [PURPOSE]: purpose.trim() } : {};

/** What an order writes. */
export function objectOf(kind: Middleware, form: Form, orderedBy: string | null) {
  const { metadata, ...object } = kind.object(form);
  const { apiVersion, kind: called, ...rest } = object;
  return {
    apiVersion,
    kind: called,
    metadata: {
      name: `${form.name}${kind.suffix ?? ''}`,
      namespace: namespaceIn(kind, form),
      labels: { ...metadata?.labels, [SERVICE_LABEL]: kind.id },
      annotations: {
        ...metadata?.annotations,
        ...noteOf(form),
        ...(orderedBy && { [ORDERED_BY]: orderedBy }),
      },
    },
    ...rest,
  };
}

const PLURAL: Record<string, string> = {
  NetworkPolicy: 'networkpolicies',
  RoleBinding: 'rolebindings',
  Secret: 'secrets',
  Service: 'services',
  ServiceAccount: 'serviceaccounts',
};

const listOf = ({ apiVersion, kind, metadata }: KubeObject) =>
  `/${apiVersion.includes('/') ? 'apis' : 'api'}/${apiVersion}/namespaces/${metadata.namespace}/${
    PLURAL[kind]
  }`;

/** All of it or nothing. The cluster deletes the rest along with the object itself. */
export async function placeOrder(kind: Middleware, form: Form): Promise<void> {
  await kind.check?.(form);
  const namespace = namespaceIn(kind, form);
  const object = objectOf(kind, form, await whoAmI());
  const rest = kind.along?.(form) ?? [];
  const made = await post(pathOf(kind, namespace), object as any);
  const { apiVersion, kind: called, metadata } = object;
  const owner = { apiVersion, kind: called, name: metadata.name, uid: made?.metadata?.uid };
  try {
    for (const each of rest) {
      await post(listOf(each), {
        ...each,
        metadata: { ...each.metadata, ownerReferences: [owner] },
      });
    }
  } catch (err) {
    await remove(pathOf(kind, namespace, metadata.name)).catch(() => {});
    throw err;
  }
}

/** Everything an order writes, to read before sending it. What is secret is left out. */
export const previewOf = (kind: Middleware, form: Form): object[] => [
  objectOf(kind, form, null),
  ...(kind.along?.(form) ?? []).map(object =>
    object.kind === 'Secret'
      ? {
          ...object,
          stringData: Object.fromEntries(
            Object.keys(object.stringData ?? {}).map(key => [key, '(not shown)'])
          ),
        }
      : object
  ),
];

/** Those ordered here, the newest first. */
export const ordersOf = (kind: Middleware, objects: any[], around: Around): MiddlewareOrder[] =>
  objects
    .filter(({ metadata }) => metadata.labels?.[SERVICE_LABEL] === kind.id)
    .map(object => {
      const { name, namespace, annotations = {}, creationTimestamp } = object.metadata;
      const isGoing = !!object.metadata.deletionTimestamp;
      const { detail, state } = kind.describe(object, around);
      return {
        key: `${kind.id}/${namespace}/${name}`,
        kind,
        name: kind.suffix ? name.replace(new RegExp(`${kind.suffix}$`), '') : name,
        namespace,
        detail,
        state: isGoing ? { state: 'reconciling' as const, label: 'Being deleted' } : state,
        created: creationTimestamp ?? '',
        purpose: annotations[PURPOSE] ?? null,
        orderedBy: annotations[ORDERED_BY] ?? null,
        isGoing,
        object,
      };
    })
    .sort((a, b) => b.created.localeCompare(a.created));

/** The key of what a form orders. */
export const keyOf = (kind: Middleware, form: Form) =>
  `${kind.id}/${namespaceIn(kind, form)}/${form.name}${kind.suffix ?? ''}`;

/** The form as it would have to be filled in to get what is there. */
export const formOf = ({ kind, name, namespace, purpose, object }: MiddlewareOrder): Form => ({
  name,
  namespace,
  ...kind.read(object),
  purpose: purpose ?? '',
});

/** Written onto it as it is by now, so whatever else was changed meanwhile stays. */
export async function changeOrder(order: MiddlewareOrder, before: Form, form: Form) {
  const { kind, object } = order;
  const path = pathOf(kind, order.namespace, object.metadata.name);
  const next = JSON.parse(JSON.stringify(await request(path)));
  next.metadata.annotations = {
    ...without(next.metadata.annotations ?? {}, PURPOSE),
    ...noteOf(form),
  };
  kind.change(next, form, before);
  // First, so that what starts anew because of the change finds it.
  for (const each of kind.along?.(form, before) ?? []) {
    await patch(`${listOf(each)}/${each.metadata.name}`, each);
  }
  await put(path, next);
}

export async function deleteOrder(order: MiddlewareOrder): Promise<void> {
  await remove(pathOf(order.kind, order.namespace, order.object.metadata.name));
  await order.kind.cleanUp?.(order);
}

export const mayOrder = (verb: Verb, { api }: Middleware, namespace: string) =>
  mayDo(verb, api.group, api.plural, namespace);
