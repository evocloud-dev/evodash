/**
 * Ordering a service, changing it and deleting it. What each one is made of is
 * in src/services.
 *
 * There is nothing to approve and nothing is kept anywhere else: the order is
 * the service's own objects, so the cluster's permissions decide who may order.
 * One object owns the rest, and the cluster removes those after it.
 */
import { patch, post, put, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { Form } from '../clouds/types';
import { SERVICES } from '../services';
import { without } from '../services/shared';
import { KubeObject, Service } from '../services/types';
import { Readiness } from './conditions';
import { Database } from './databases';
import { ANSWERS, mayDo, notes, ORDERED_BY, PURPOSE, Verb, whoAmI } from './orders';

/** Marks what was ordered here, among the databases made in other ways. */
export const SERVICE_LABEL = 'evocloud.dev/service';

const PLURAL: Record<string, string> = {
  Cluster: 'clusters',
  ClickHouseInstallation: 'clickhouseinstallations',
  ClickHouseKeeperInstallation: 'clickhousekeeperinstallations',
  DocumentDB: 'dbs',
  Dragonfly: 'dragonflies',
  Kafka: 'kafkas',
  KafkaNodePool: 'kafkanodepools',
  KafkaUser: 'kafkausers',
  OpenSearchCluster: 'opensearchclusters',
  RabbitmqCluster: 'rabbitmqclusters',
  RedisReplication: 'redisreplications',
  Secret: 'secrets',
};

const listPath = ({ apiVersion, kind }: KubeObject, namespace?: string) =>
  `/${apiVersion.includes('/') ? 'apis' : 'api'}/${apiVersion}` +
  `${namespace ? `/namespaces/${namespace}` : ''}/${PLURAL[kind]}`;

const pathOf = (object: KubeObject) =>
  `${listPath(object, object.metadata.namespace)}/${object.metadata.name}`;

/** Any order of a service, for what is the same in all of them. */
const sampleOf = (service: Service) =>
  service.objects({
    name: 'x',
    namespace: 'x',
    ...Object.fromEntries(
      service.fields.map(f => [
        f.key,
        f.type === 'choice' ? f.start ?? f.choices[0].value : 'start' in f ? f.start : '',
      ])
    ),
  });

const mainOf = (service: Service, objects: KubeObject[]) =>
  objects.find(o => o.kind === service.main)!;

/** Where a service's own kind is listed. */
export const mainPath = (service: Service) => listPath(mainOf(service, sampleOf(service)));

export const mayService = (verb: Verb, service: Service, namespace: string) => {
  const { apiVersion, kind } = mainOf(service, sampleOf(service));
  return mayDo(verb, apiVersion.split('/')[0], PLURAL[kind], namespace);
};

/* --------------------------------------------------------------- ordering */

/** Everything an order writes, but for the password. */
export function serviceObjects(
  service: Service,
  form: Form,
  orderedBy: string | null
): KubeObject[] {
  const answers = without(form, 'name', 'namespace');
  return service.objects(form).map(object => {
    service.set(object, form);
    const isMain = object.kind === service.main;
    return {
      ...object,
      metadata: {
        ...object.metadata,
        labels: { ...object.metadata.labels, ...(isMain && { [SERVICE_LABEL]: service.id }) },
        ...(isMain && {
          annotations: { ...notes(answers), ...(orderedBy && { [ORDERED_BY]: orderedBy }) },
        }),
      },
    };
  });
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** 32 letters and numbers, each as likely as any other. */
export function newPassword(): string {
  let password = '';
  while (password.length < 32) {
    for (const byte of crypto.getRandomValues(new Uint8Array(64))) {
      // Bytes past the last whole round would favour the first letters.
      if (byte < 256 - (256 % LETTERS.length) && password.length < 32) {
        password += LETTERS[byte % LETTERS.length];
      }
    }
  }
  return password;
}

/** All of it or nothing: what was written is taken back when the rest is refused. */
export async function placeService(service: Service, form: Form): Promise<void> {
  const objects = serviceObjects(service, form, await whoAmI());
  const written: KubeObject[] = [];
  let owner: object | null = null;
  try {
    for (const object of objects) {
      const answer = await post(listPath(object, form.namespace), {
        ...object,
        ...(object.kind === 'Secret' && {
          stringData: { ...object.stringData, password: newPassword() },
        }),
        ...(owner && { metadata: { ...object.metadata, ownerReferences: [owner] } }),
      });
      if (object.kind === service.main) {
        const { apiVersion, kind, metadata } = object;
        owner = { apiVersion, kind, name: metadata.name, uid: answer.metadata.uid };
        const before = [...written];
        written.push(object);
        for (const earlier of before) {
          await patch(pathOf(earlier), { metadata: { ownerReferences: [owner] } });
        }
      } else {
        written.push(object);
      }
    }
  } catch (err) {
    for (const object of written.reverse()) {
      await remove(pathOf(object)).catch(() => {});
    }
    throw err;
  }
}

/* ---------------------------------------------------------------- reading */

export interface ServiceOrder {
  key: string;
  name: string;
  namespace: string;
  service: Service;
  /** What it was ordered with. What can be changed may differ by now. */
  answers: Form;
  purpose: string | null;
  orderedBy: string | null;
  db: Database;
  state: Readiness;
}

const parsed = (json: string | undefined): Form => {
  try {
    const answers = JSON.parse(json ?? '{}');
    return answers && typeof answers === 'object' ? answers : {};
  } catch {
    return {};
  }
};

/** How long its program may take to say something about a new one. */
const QUIET_MS = 5 * 60 * 1000;

function stateOf({ record, health, created }: Database, now: number): Readiness {
  if (record.metadata.deletionTimestamp) {
    return { state: 'reconciling', label: 'Being deleted' };
  }
  return health.state === 'unknown' && now - Date.parse(created ?? '') < QUIET_MS
    ? { state: 'reconciling', label: 'Starting' }
    : health;
}

/** Those ordered here, the newest first. */
export function serviceOrdersOf(databases: Database[], now = Date.now()): ServiceOrder[] {
  return databases
    .flatMap(db => {
      const { labels, annotations = {} } = db.record.metadata;
      const service = SERVICES.find(s => s.id === labels?.[SERVICE_LABEL]);
      if (!service || db.record.kind !== service.main) {
        return [];
      }
      return {
        key: `${service.id}/${db.ns}/${db.name}`,
        name: db.name,
        namespace: db.ns,
        service,
        answers: parsed(annotations[ANSWERS]),
        purpose: annotations[PURPOSE] ?? null,
        orderedBy: annotations[ORDERED_BY] ?? null,
        db: { ...db, secret: db.secret ?? service.login(db.name) },
        state: stateOf(db, now),
      };
    })
    .sort((a, b) => (b.db.created ?? '').localeCompare(a.db.created ?? ''));
}

const whereabouts = ({ name, namespace }: ServiceOrder) => ({ name, namespace });

/** What it was made of, as each part is now. */
async function partsOf(order: ServiceOrder): Promise<KubeObject[]> {
  const { service, answers } = order;
  const objects = service.objects({ ...answers, ...whereabouts(order) });
  return Promise.all(
    objects
      .filter(({ kind }) => kind !== 'Secret' && kind !== 'KafkaUser')
      .map(object => request(pathOf(object)))
  );
}

/** The form as it would have to be filled in to get what is there now. */
export async function formNow(order: ServiceOrder): Promise<Form> {
  return {
    ...order.answers,
    ...order.service.read(await partsOf(order)),
    ...whereabouts(order),
    purpose: order.purpose ?? '',
  };
}

/* --------------------------------------------------- changing and deleting */

/**
 * Write what differs between the form as it was opened and as it is now, onto
 * the parts as they are by now. Whatever else was changed meanwhile stays.
 */
export async function changeService(order: ServiceOrder, before: Form, form: Form): Promise<void> {
  const { service } = order;
  const changed = Object.fromEntries(
    Object.entries(form).filter(([key, value]) => value !== before[key])
  );
  for (const part of await partsOf(order)) {
    const next: KubeObject = JSON.parse(JSON.stringify(part));
    service.set(next, changed);
    if (next.kind === service.main) {
      next.metadata.annotations = {
        ...without(next.metadata.annotations ?? {}, PURPOSE),
        ...notes(without(form, 'name', 'namespace')),
      };
    }
    if (JSON.stringify(next) !== JSON.stringify(part)) {
      // With its version along: the cluster refuses it when somebody was faster.
      await put(pathOf(next), next as any);
    }
  }
}

export const deleteService = ({ db }: ServiceOrder): Promise<unknown> => remove(pathOf(db.record));

/**
 * What keeps its pods from starting, in the cluster's own words. Its program
 * often only says that it waits.
 */
export async function whyWaiting({ service, name, namespace }: ServiceOrder) {
  try {
    const { items = [] } = await request(
      `/api/v1/namespaces/${namespace}/pods?labelSelector=${encodeURIComponent(service.pods(name))}`
    );
    return waitingFor(items);
  } catch {
    return null;
  }
}

/** Waiting that passes by itself. */
const USUAL = ['ContainerCreating', 'PodInitializing'];

export function waitingFor(pods: any[]): string | null {
  for (const { status = {} } of pods) {
    const placed = status.conditions?.find((c: any) => c.type === 'PodScheduled');
    if (placed?.status === 'False' && placed.message) {
      return placed.message;
    }
    const statuses = [...(status.initContainerStatuses ?? []), ...(status.containerStatuses ?? [])];
    const waiting = statuses
      .map((s: any) => s.state?.waiting)
      .find(w => w?.reason && !USUAL.includes(w.reason));
    if (waiting) {
      return waiting.message ? `${waiting.reason}: ${waiting.message}` : waiting.reason;
    }
  }
  return null;
}
