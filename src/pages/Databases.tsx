/**
 * Databases — every database on the cluster, whichever operator runs it.
 *
 * Nine operators, nine custom resources, nine ways of saying "it is fine". This
 * page puts them in one list: is it running, which version, how many copies,
 * how much disk. Opening one gives the address to connect to.
 *
 * It only reads. Creating and changing databases stays with whatever deployed
 * them, and no password is fetched, only the name of the Secret holding it.
 *
 * This file is composition only. Reading each operator's account is in
 * k8s/databases.ts, the lists in databases/useDatabases.ts, and arranging them
 * in databases/model.ts.
 */
import React from 'react';
import { readyTone, tally } from '../k8s/conditions';
import { Database, formatBytes } from '../k8s/databases';
import {
  age,
  Chip,
  CLIP,
  Column,
  DataTable,
  Dot,
  EvoPage,
  FilterSelect,
  firstRealError,
  FolderIcon,
  LiveBadge,
  Mono,
  Notice,
  Pill,
  SearchBox,
  SectionHeading,
  SidePanel,
  StatGrid,
  usePalette,
  useRevision,
  useSidePanelViable,
} from '../ui/chrome';
import { ListToolbar, useListView } from '../ui/listView';
import { DatabaseCard } from './databases/DatabaseCard';
import { DatabaseDetail } from './databases/DatabaseDetail';
import {
  copiesText,
  copiesTitle,
  DEFAULT_SORT,
  EXPORT_FIELDS,
  GROUP_FIELDS,
  matchesDatabase,
  optionsOf,
  SORT_FIELDS,
  STATE_LABEL,
} from './databases/model';
import { useDatabases } from './databases/useDatabases';

const SORTABLE = SORT_FIELDS.map(f => f.key);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export default function Databases() {
  const C = usePalette();

  const [q, setQ] = React.useState('');
  const [engine, setEngine] = React.useState('all');
  const [ns, setNs] = React.useState('all');
  const [state, setState] = React.useState('all');
  /** The key, not the database, so an open panel follows the live list. */
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const [closed, setClosed] = React.useState<Record<string, boolean>>({});
  const panelViable = useSidePanelViable();

  const { databases, loading, notInstalled, unreadable, queries } = useDatabases();
  const revision = useRevision(queries);

  const shown = React.useMemo(
    () => databases.filter(d => matchesDatabase(d, { query: q, engine, ns, state })),
    [databases, q, engine, ns, state]
  );
  const filtering = !!q.trim() || engine !== 'all' || ns !== 'all' || state !== 'all';
  const clearFilters = () => {
    setQ('');
    setEngine('all');
    setNs('all');
    setState('all');
  };

  const list = useListView({
    id: 'databases',
    rows: shown,
    sortFields: SORT_FIELDS,
    groupFields: GROUP_FIELDS,
    defaultSort: DEFAULT_SORT,
  });

  const counts = tally(databases.map(d => d.health.state));
  const notRunning = counts.total - counts.ready - counts.suspended;
  const engines = new Set(databases.map(d => d.engine)).size;
  // Only the databases that say both, so the ring compares like with like.
  const counted = databases.filter(d => d.ready !== null && d.copies !== null);
  const copiesUp = counted.reduce((n, d) => n + (d.ready ?? 0), 0);
  const copiesAsked = counted.reduce((n, d) => n + (d.copies ?? 0), 0);
  const bytes = databases.reduce((n, d) => n + (d.storage?.bytes ?? 0), 0);

  const selected = selectedKey ? databases.find(d => d.key === selectedKey) ?? null : null;
  const open = (db: Database) => (panelViable ? () => setSelectedKey(db.key) : undefined);

  let summary: React.ReactNode;
  if (loading) {
    summary = 'Reading databases from the cluster';
  } else if (notInstalled) {
    summary = 'No database operator is installed on this cluster';
  } else if (filtering) {
    summary = `${shown.length} of ${plural(databases.length, 'database')} match`;
  } else {
    summary = `${plural(databases.length, 'database')} · ${plural(engines, 'engine')}`;
  }

  const columns: Column<Database>[] = [
    {
      key: 'name',
      label: 'Database',
      width: 'minmax(120px, 1.3fr)',
      render: db => (
        <span title={db.name} style={{ ...CLIP, fontSize: '13.5px', fontWeight: 600, minWidth: 0 }}>
          {db.name}
        </span>
      ),
    },
    {
      key: 'engine',
      label: 'Engine',
      width: 'minmax(120px, 1fr)',
      render: db => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
          <Pill fg={C.accent} bg={C.accentSoft} border={C.accentBorder}>
            {db.engine}
          </Pill>
          {db.shape && (
            <Mono C={C} color={C.textDimmer} title={db.shape}>
              {db.shape}
            </Mono>
          )}
        </div>
      ),
    },
    {
      key: 'version',
      label: 'Version',
      width: '76px',
      render: db => (
        <Mono C={C} color={db.version ? C.textValue : C.textDimmer}>
          {db.version ?? '—'}
        </Mono>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      width: '104px',
      render: db => {
        const tone = readyTone(C, db.health.state);
        const note = db.health.message ?? db.health.label;
        return (
          <>
            <Dot color={tone.fg} title={note} />
            <Mono C={C} color={tone.fg} title={note}>
              {db.health.label}
            </Mono>
          </>
        );
      },
    },
    {
      key: 'copies',
      label: 'Copies',
      width: '66px',
      render: db => (
        <Mono C={C} color={C.textValue} title={copiesTitle(db)}>
          {copiesText(db)}
        </Mono>
      ),
    },
    {
      key: 'storage',
      label: 'Storage',
      width: '78px',
      render: db => (
        <Mono
          C={C}
          color={db.storage?.bytes ? C.textValue : C.textDimmer}
          title={db.storage?.detail ?? 'The size is not reported'}
        >
          {db.storage?.label ?? '—'}
        </Mono>
      ),
    },
    {
      key: 'ns',
      label: 'Namespace',
      width: 'minmax(80px, 0.9fr)',
      render: db => (
        <Chip C={C} title={db.ns}>
          {db.ns}
        </Chip>
      ),
    },
    {
      key: 'age',
      label: 'Age',
      width: '50px',
      align: 'right',
      render: db => (
        <Mono C={C} color={C.textDimmer} title={db.created ?? undefined}>
          {age(db.created)}
        </Mono>
      ),
    },
  ];

  const actions = (
    <>
      <SearchBox C={C} value={q} onChange={setQ} placeholder="Filter databases" />
      <FilterSelect
        C={C}
        value={engine}
        onChange={setEngine}
        options={optionsOf(databases, d => d.engine, 'All engines')}
        label="Filter by engine"
        icon={<FolderIcon size={14} stroke={C.textDim} />}
      />
      <FilterSelect
        C={C}
        value={ns}
        onChange={setNs}
        options={optionsOf(databases, d => d.ns, 'All namespaces')}
        label="Filter by namespace"
      />
      <FilterSelect
        C={C}
        value={state}
        onChange={setState}
        options={[
          { value: 'all', label: 'Any status' },
          ...(['ready', 'reconciling', 'failed', 'suspended', 'unknown'] as const).map(s => ({
            value: s,
            label: `${STATE_LABEL[s]} (${counts[s]})`,
          })),
        ]}
        label="Filter by status"
      />
      <LiveBadge
        C={C}
        fetching={queries.some(query => query.isFetching)}
        error={firstRealError(queries)}
        revision={revision}
        what="databases"
      />
    </>
  );

  const unreadableNote = unreadable.map(u => `${u.what} (${u.reason})`).join(', ');

  let body: React.ReactNode;
  if (loading) {
    body = (
      <Notice C={C} busy title="Loading databases">
        Reading databases from the cluster.
      </Notice>
    );
  } else if (notInstalled) {
    body = (
      <Notice C={C} title="No databases here yet">
        This page lists PostgreSQL, Kafka, Redis, RabbitMQ, ClickHouse, OpenSearch, Dragonfly,
        DocumentDB and OceanBase databases run by an operator. None of those operators is installed
        on this cluster.
      </Notice>
    );
  } else if (databases.length === 0) {
    body = unreadable.length ? (
      <Notice C={C} title="Could not read the databases">
        {unreadableNote}
      </Notice>
    ) : (
      <Notice C={C} title="No databases here yet">
        A database operator is installed, but nobody has created a database with it.
      </Notice>
    );
  } else {
    body = (
      <>
        <StatGrid
          C={C}
          min="220px"
          stats={[
            {
              label: 'Databases',
              value: databases.length,
              sub: plural(engines, 'engine'),
            },
            {
              label: 'Running',
              value: counts.ready,
              sub: `of ${counts.total}`,
              tone: counts.ready === counts.total ? C.healthy : undefined,
              ratio: { value: counts.ready, total: counts.total, of: 'running' },
            },
            {
              label: 'Need attention',
              value: notRunning,
              sub: notRunning ? 'not fully running' : 'none',
              tone: counts.failed ? C.danger : notRunning ? C.gold : undefined,
              ratio: { value: notRunning, total: counts.total, of: 'not fully running' },
            },
            {
              label: 'Copies ready',
              value: copiesUp,
              sub: `of ${copiesAsked}`,
              ratio: { value: copiesUp, total: copiesAsked, of: 'ready' },
            },
            {
              label: 'Storage',
              value: bytes ? formatBytes(bytes) : '0',
              sub: 'asked for, all copies',
            },
          ]}
        />

        {unreadable.length > 0 && (
          <div
            role="status"
            style={{
              marginTop: '16px',
              padding: '9px 12px',
              border: `1px solid ${C.goldBorder}`,
              borderRadius: '8px',
              background: C.goldSoft,
              fontSize: '12.5px',
              color: C.textMuted,
            }}
          >
            Some things could not be read, so this list may be incomplete: {unreadableNote}.
          </div>
        )}

        <section style={{ marginTop: '26px' }}>
          <ListToolbar
            C={C}
            list={list}
            shown={shown.length}
            total={databases.length}
            noun="databases"
            onClearFilters={filtering ? clearFilters : undefined}
            sortFields={SORT_FIELDS}
            groupFields={GROUP_FIELDS}
            exportFields={EXPORT_FIELDS}
            exportName="Databases"
          />
          {shown.length === 0 ? (
            <div
              style={{
                padding: '22px',
                border: `1px dashed ${C.border}`,
                borderRadius: '10px',
                background: C.surfaceSunken,
                fontSize: '12.5px',
                color: C.textMuted,
                textAlign: 'center',
              }}
            >
              No databases match the current filters.
            </div>
          ) : (
            list.groups.map(group => (
              <section key={group.name} style={{ marginBottom: list.grouped ? '22px' : 0 }}>
                {list.grouped && (
                  <SectionHeading
                    C={C}
                    label={group.name}
                    count={group.rows.length}
                    open={!closed[group.name]}
                    onToggle={() => setClosed(s => ({ ...s, [group.name]: !s[group.name] }))}
                  />
                )}
                {!closed[group.name] &&
                  (list.view === 'grid' ? (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
                        gap: '12px',
                      }}
                    >
                      {group.rows.map(db => (
                        <DatabaseCard key={db.key} C={C} db={db} onOpen={open(db)} />
                      ))}
                    </div>
                  ) : (
                    <DataTable
                      C={C}
                      columns={columns}
                      rows={group.rows}
                      rowKey={db => db.key}
                      sort={list.sort}
                      onSort={list.sortBy}
                      sortable={SORTABLE}
                      onRowClick={panelViable ? db => setSelectedKey(db.key) : undefined}
                      rowLabel={db => db.name}
                    />
                  ))}
              </section>
            ))
          )}
        </section>
      </>
    );
  }

  return (
    <EvoPage section="Databases" title="Databases" summary={summary} actions={actions}>
      {body}

      <SidePanel
        C={C}
        open={!!selected}
        title={selected?.name ?? ''}
        subtitle={selected && `${selected.engine} · ${selected.ns}`}
        onClose={() => setSelectedKey(null)}
      >
        {selected && (
          <div style={{ padding: '16px' }}>
            <DatabaseDetail C={C} db={selected} />
          </div>
        )}
      </SidePanel>
    </EvoPage>
  );
}
