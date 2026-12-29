/**
 * Filtering, sorting, grouping and export for the Databases page.
 *
 * What a database is, and how each operator's account of one is read, is in
 * k8s/databases.ts. This is only how the list of them is arranged.
 */
import { ReadyState } from '../../k8s/conditions';
import { Database } from '../../k8s/databases';
import { ExportField, GroupField, SortField, SortState } from '../../ui/listModel';

export interface DatabaseFilter {
  query: string;
  engine: string;
  ns: string;
  state: string;
}

export function matchesDatabase(db: Database, filter: DatabaseFilter): boolean {
  const query = filter.query.trim().toLowerCase();
  if (query) {
    const haystack = [
      db.name,
      db.ns,
      db.engine,
      db.shape ?? '',
      db.version ?? '',
      // So an address found in an app's settings leads back to its database.
      ...db.addresses.map(a => a.address),
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(query)) {
      return false;
    }
  }
  return (
    (filter.engine === 'all' || db.engine === filter.engine) &&
    (filter.ns === 'all' || db.ns === filter.ns) &&
    (filter.state === 'all' || db.health.state === filter.state)
  );
}

/** The values a filter offers, with how many databases have each. */
export function optionsOf(
  databases: Database[],
  value: (db: Database) => string,
  all: string
): { value: string; label: string }[] {
  const counts = new Map<string, number>();
  for (const db of databases) {
    counts.set(value(db), (counts.get(value(db)) ?? 0) + 1);
  }
  return [
    { value: 'all', label: all },
    ...[...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, n]) => ({ value: name, label: `${name} (${n})` })),
  ];
}

/** "2/3", or "3" when nothing on the cluster says how many are up. */
export function copiesText(db: Database): string {
  if (db.copies === null) {
    return db.ready === null ? '—' : String(db.ready);
  }
  return db.ready === null ? String(db.copies) : `${db.ready}/${db.copies}`;
}

export function copiesTitle(db: Database): string {
  if (db.copies === null && db.ready === null) {
    return 'The number of copies is not reported';
  }
  if (db.ready === null) {
    return `${db.copies} asked for. How many are ready is not reported`;
  }
  return db.copies === null ? `${db.ready} ready` : `${db.ready} of ${db.copies} ready`;
}

/* ------------------------------------------------- sort, group and export */

/** Problems first: what needs looking at sorts to the top. */
const STATE_ORDER: ReadyState[] = ['failed', 'reconciling', 'suspended', 'unknown', 'ready'];

export const STATE_LABEL: Record<ReadyState, string> = {
  failed: 'Down or failed',
  reconciling: 'Changing or degraded',
  suspended: 'Stopped',
  unknown: 'Unknown',
  ready: 'Running',
};

export const SORT_FIELDS: SortField<Database>[] = [
  { key: 'name', label: 'Name', value: d => d.name },
  { key: 'engine', label: 'Engine', value: d => d.engine },
  { key: 'ns', label: 'Namespace', value: d => d.ns },
  {
    key: 'status',
    label: 'Status (problems first)',
    value: d => STATE_ORDER.indexOf(d.health.state),
  },
  { key: 'copies', label: 'Copies', value: d => d.copies, firstDir: 'desc' },
  { key: 'storage', label: 'Storage', value: d => d.storage?.bytes ?? null, firstDir: 'desc' },
  {
    key: 'age',
    label: 'Created',
    value: d => (d.created ? Date.parse(d.created) : null),
    firstDir: 'desc',
  },
];

export const DEFAULT_SORT: SortState = { key: 'status', dir: 'asc' };

export const GROUP_FIELDS: GroupField<Database>[] = [
  { key: 'engine', label: 'Engine', value: d => d.engine },
  { key: 'ns', label: 'Namespace', value: d => d.ns },
  {
    key: 'status',
    label: 'Status',
    value: d => STATE_LABEL[d.health.state],
    order: STATE_ORDER.map(s => STATE_LABEL[s]),
  },
];

export const EXPORT_FIELDS: ExportField<Database>[] = [
  { label: 'name', value: d => d.name },
  { label: 'namespace', value: d => d.ns },
  { label: 'engine', value: d => d.engine },
  { label: 'version', value: d => d.version },
  { label: 'status', value: d => d.health.label },
  { label: 'message', value: d => d.health.message ?? null },
  { label: 'copies ready', value: d => d.ready },
  { label: 'copies', value: d => d.copies },
  { label: 'storage', value: d => d.storage?.label ?? null },
  { label: 'addresses', value: d => d.addresses.map(a => a.address).join(' ') },
  { label: 'created', value: d => d.created },
];
