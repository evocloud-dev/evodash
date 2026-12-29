/**
 * What the cluster costs, as OpenCost works it out.
 *
 * OpenCost runs in the cluster, watches what every pod asks for and uses, and
 * puts a price on it. EvoCloud installs it. It keeps no custom resources, so
 * unlike the rest of the plugin this reads its API, through the Kubernetes API
 * server's proxy: nothing has to be exposed, and the user's own permissions
 * decide who may look.
 *
 * Its figures are estimates and never a bill. {@link priceSource} says whose
 * prices they are, because on a server at home OpenCost still answers in
 * dollars, using a cloud provider's list prices.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';

/* ------------------------------------------------------------ what it says */

/** The fields read from one of OpenCost's allocations. */
export interface RawAllocation {
  name?: string;
  properties?: { controller?: string; controllerKind?: string; namespace?: string } | null;
  /** The day it was asked about. */
  window?: { start?: string; end?: string } | null;
  /** When it really ran within that. */
  start?: string;
  end?: string;
  cpuCost?: number | null;
  ramCost?: number | null;
  pvCost?: number | null;
  networkCost?: number | null;
  loadBalancerCost?: number | null;
  totalCost?: number | null;
  /** What was used of what was asked for; 1 is all of it. */
  totalEfficiency?: number | null;
}

/** One set per day, or a single one for the whole period. */
export type RawSets = (Record<string, RawAllocation> | null)[];

/* ------------------------------------------------------------- what we say */

export interface Costs {
  total: number;
  cpu: number;
  memory: number;
  storage: number;
  /** Traffic and load balancers. */
  network: number;
  /** Whatever else the total holds: GPUs, shared and outside costs. */
  other: number;
}

/** Something money is spent on: a namespace, or a workload in one. */
export interface Spender {
  key: string;
  name: string;
  /** "deployment"; null for a namespace. */
  kind: string | null;
  costs: Costs;
  /** 0.4 is 40% of what it asked for. Null when it asked for and used nothing. */
  efficiency: number | null;
}

export interface Day {
  /** Start of the day, ISO. */
  date: string;
  used: number;
  unused: number;
  /** Still going on, so its figure will grow. */
  partial: boolean;
}

export interface CostReport {
  /** Everything: what ran, and what was paid for and stood idle. */
  total: number;
  /** All that ran, by what it was spent on. */
  used: Costs;
  /** Node capacity nothing asked for. */
  idle: number;
  /** Disks that no pod uses. */
  unusedDisks: number;
  /** What a month costs at this rate. Null while there is too little to go by. */
  monthly: number | null;
  /** Hours the figures really cover, which is less than asked for on a new install. */
  hours: number;
  days: Day[];
  namespaces: Spender[];
}

const n = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const NOTHING: Costs = { total: 0, cpu: 0, memory: 0, storage: 0, network: 0, other: 0 };

function costsOf(raw: RawAllocation): Costs {
  const cpu = n(raw.cpuCost);
  const memory = n(raw.ramCost);
  const storage = n(raw.pvCost);
  const network = n(raw.networkCost) + n(raw.loadBalancerCost);
  const total = n(raw.totalCost);
  const other = total - cpu - memory - storage - network;
  // The parts carry rounding of their own; a millionth of a cent is not a GPU.
  return { total, cpu, memory, storage, network, other: other > 1e-6 ? other : 0 };
}

function add(a: Costs, b: Costs): Costs {
  return {
    total: a.total + b.total,
    cpu: a.cpu + b.cpu,
    memory: a.memory + b.memory,
    storage: a.storage + b.storage,
    network: a.network + b.network,
    other: a.other + b.other,
  };
}

/** Names OpenCost gives to money no namespace spent. */
const isIdle = (name: string) => name.endsWith('__idle__');
const isUnusedDisk = (name: string) => name.includes('__unmounted__');

/** Adds the same spender up over the days, or over a single set. */
function spendersOf(sets: RawSets, describe: (name: string, raw: RawAllocation) => Spender) {
  const found = new Map<string, { spender: Spender; weighed: number; weight: number }>();
  for (const set of sets) {
    for (const [name, raw] of Object.entries(set ?? {})) {
      if (isIdle(name) || isUnusedDisk(name)) {
        continue;
      }
      let entry = found.get(name);
      if (!entry) {
        entry = { spender: describe(name, raw), weighed: 0, weight: 0 };
        found.set(name, entry);
      }
      const costs = costsOf(raw);
      entry.spender.costs = add(entry.spender.costs, costs);
      // Days are weighed by what was spent, as OpenCost does within a day: a
      // busy day says more about waste than an hour at the end of one.
      if (typeof raw.totalEfficiency === 'number') {
        entry.weighed += raw.totalEfficiency * (costs.cpu + costs.memory);
        entry.weight += costs.cpu + costs.memory;
      }
    }
  }
  return [...found.values()]
    .map(({ spender, weighed, weight }) => ({
      ...spender,
      efficiency: weight > 0 ? weighed / weight : null,
    }))
    .sort((a, b) => b.costs.total - a.costs.total || a.name.localeCompare(b.name));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** The average month. */
const MONTH_HOURS = 730;
/** Under this, one odd hour would decide the whole month. */
const ENOUGH_HOURS = 6;

function daysOf(sets: RawSets, now: number): Day[] {
  // A day with nothing in it does not even say which day it is, so days are
  // counted from the first that does. Empty ones before it are from before
  // OpenCost was installed, and are left out rather than drawn as free.
  const first = sets.findIndex(set => Object.keys(set ?? {}).length > 0);
  if (first < 0) {
    return [];
  }
  const last =
    sets.length - 1 - [...sets].reverse().findIndex(s => Object.keys(s ?? {}).length > 0);
  const start = Date.parse(
    Object.values(sets[first] ?? {}).find(a => a.window?.start)?.window?.start ?? ''
  );
  if (Number.isNaN(start)) {
    return [];
  }

  return sets.slice(first, last + 1).map((set, i) => {
    const at = start + i * DAY_MS;
    const day: Day = {
      date: new Date(at).toISOString(),
      used: 0,
      unused: 0,
      partial: at + DAY_MS > now,
    };
    for (const [name, raw] of Object.entries(set ?? {})) {
      if (isIdle(name) || isUnusedDisk(name)) {
        day.unused += n(raw.totalCost);
      } else {
        day.used += n(raw.totalCost);
      }
    }
    return day;
  });
}

/** The time between the first and the last thing seen running. */
function hoursOf(sets: RawSets): number {
  let from = Infinity;
  let to = -Infinity;
  for (const set of sets) {
    for (const raw of Object.values(set ?? {})) {
      const start = Date.parse(raw.start ?? '');
      const end = Date.parse(raw.end ?? '');
      if (!Number.isNaN(start) && !Number.isNaN(end)) {
        from = Math.min(from, start);
        to = Math.max(to, end);
      }
    }
  }
  return to > from ? (to - from) / HOUR_MS : 0;
}

/** The namespaces' answer, one set per day, as a report. */
export function reportOf(sets: RawSets, now = Date.now()): CostReport {
  const namespaces = spendersOf(sets, name => ({
    key: name,
    name: name === '__unallocated__' ? 'No namespace' : name,
    kind: null,
    costs: NOTHING,
    efficiency: null,
  }));
  const used = namespaces.reduce((sum, ns) => add(sum, ns.costs), NOTHING);

  let idle = 0;
  let unusedDisks = 0;
  for (const set of sets) {
    for (const [name, raw] of Object.entries(set ?? {})) {
      if (isIdle(name)) {
        idle += n(raw.totalCost);
      } else if (isUnusedDisk(name)) {
        unusedDisks += n(raw.totalCost);
      }
    }
  }

  const total = used.total + idle + unusedDisks;
  const hours = hoursOf(sets);
  return {
    total,
    used,
    idle,
    unusedDisks,
    hours,
    monthly: hours >= ENOUGH_HOURS ? (total / hours) * MONTH_HOURS : null,
    days: daysOf(sets, now),
    namespaces,
  };
}

/** The workloads of one namespace, dearest first. */
export function workloadsOf(sets: RawSets): Spender[] {
  return spendersOf(sets, (name, raw) => {
    const controller = raw.properties?.controller;
    const kind = raw.properties?.controllerKind;
    const alone = !controller || controller === '__unallocated__' || /__unallocated__/.test(name);
    return {
      key: name,
      name: alone ? 'Pods started on their own' : controller,
      kind: alone ? null : kind ?? null,
      costs: NOTHING,
      efficiency: null,
    };
  });
}

/* ------------------------------------------------------------------ prices */

/**
 * Whose prices these are.
 *
 * `built-in`: nobody told OpenCost any, so it uses the ones it ships with,
 * Google Cloud's for the US. `own`: somebody set them. `cloud`: the list prices
 * of the provider the cluster runs on.
 */
export type PriceSource =
  | { kind: 'built-in' }
  | { kind: 'own' }
  | { kind: 'cloud'; provider: string }
  | { kind: 'unknown' };

/** OpenCost's built-in price of one CPU for an hour, from its configs/default.json. */
const BUILT_IN_CPU = '0.031611';

export function priceSource(info: unknown, pricing: unknown): PriceSource {
  const provider = (info as { provider?: string } | null)?.provider;
  if (!provider) {
    return { kind: 'unknown' };
  }
  if (provider.toLowerCase() !== 'custom') {
    return { kind: 'cloud', provider };
  }
  if (!pricing || Object.keys(pricing).length === 0) {
    return { kind: 'unknown' };
  }
  return { kind: JSON.stringify(pricing).includes(BUILT_IN_CPU) ? 'built-in' : 'own' };
}

/* ----------------------------------------------------------------- asking */

/** Where OpenCost answers. */
export interface OpenCostAt {
  namespace: string;
  service: string;
  port: number;
}

const API_PORT = 9003;

/** The Service with OpenCost's API among those labelled as its own. */
export function openCostAt(list: { items?: any[] } | null): OpenCostAt | null {
  for (const service of list?.items ?? []) {
    const ports: { name?: string; port: number }[] = service.spec?.ports ?? [];
    // By number first: the same Service also carries its web page and more.
    const api = ports.find(p => p.port === API_PORT) ?? ports.find(p => p.name === 'http');
    if (api) {
      return {
        namespace: service.metadata.namespace,
        service: service.metadata.name,
        port: api.port,
      };
    }
  }
  return null;
}

export async function findOpenCost(): Promise<OpenCostAt | null> {
  const query = new URLSearchParams({ labelSelector: 'app.kubernetes.io/name=opencost' });
  return openCostAt(await request(`/api/v1/services?${query}`));
}

/** A month, day by day, is thirty questions to Prometheus one after the other. */
const PATIENCE_MS = 3 * 60 * 1000;

async function ask(at: OpenCostAt, path: string, params: Record<string, string> = {}) {
  const query = new URLSearchParams(params).toString();
  const answer = await request(
    `/api/v1/namespaces/${at.namespace}/services/${at.service}:${at.port}/proxy${path}${
      query ? `?${query}` : ''
    }`,
    { timeout: PATIENCE_MS }
  );
  // It can answer 200 and carry the failure inside.
  if (answer?.code && answer.code !== 200) {
    throw new Error(answer.message || `OpenCost answered with code ${answer.code}`);
  }
  return answer?.data;
}

/** The periods offered. The keys are OpenCost's own words for them. */
export const PERIODS = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'lastmonth', label: 'Last month' },
];

export async function fetchReport(at: OpenCostAt, period: string): Promise<CostReport> {
  const sets = await ask(at, '/allocation', {
    window: period,
    aggregate: 'namespace',
    step: '1d',
    includeIdle: 'true',
  });
  return reportOf(sets ?? []);
}

export async function fetchWorkloads(
  at: OpenCostAt,
  period: string,
  namespace: string
): Promise<Spender[]> {
  const sets = await ask(at, '/allocation', {
    window: period,
    aggregate: 'controllerKind,controller',
    accumulate: 'true',
    filter: `namespace:"${namespace}"`,
  });
  return workloadsOf(sets ?? []);
}

/** Never fails: not knowing whose prices they are is an answer the page can give. */
export async function fetchPriceSource(at: OpenCostAt): Promise<PriceSource> {
  const [info, pricing] = await Promise.all([
    ask(at, '/clusterInfo').catch(() => null),
    ask(at, '/pricingSourceSummary').catch(() => null),
  ]);
  return priceSource(info, pricing);
}

/* ----------------------------------------------------------------- format */

/** `$1,204`, `$12.40`, `<$0.01`: cents only while they matter. */
export function money(amount: number): string {
  if (amount > 0 && amount < 0.01) {
    return '<$0.01';
  }
  const digits = amount >= 1000 ? 0 : 2;
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function percent(part: number, whole: number): string {
  if (!(whole > 0)) {
    return '0%';
  }
  const share = (part / whole) * 100;
  return share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
}
