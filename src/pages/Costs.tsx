/**
 * Costs — what the cluster costs, and which namespaces spend it.
 *
 * The figures are OpenCost's, which EvoCloud installs. They answer three
 * questions in turn: how much is it, is any of it wasted, and who is spending
 * it. Opening a namespace goes one step further, to its workloads.
 *
 * They are estimates, and the page says so above everything else, because a
 * dollar sign is taken for a bill.
 *
 * This file is composition only. Reading OpenCost is in k8s/opencost.ts, keeping
 * what was read in costs/useCosts.ts, and the wording in costs/model.ts.
 */
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import { Costs as CostParts, money, percent, PERIODS, Spender } from '../k8s/opencost';
import {
  CLIP,
  Code,
  Column,
  DataTable,
  EvoPage,
  FilterSelect,
  GhostButton,
  Mono,
  Notice,
  Panel,
  SearchBox,
  SidePanel,
  StatGrid,
  usePalette,
  useSidePanelViable,
} from '../ui/chrome';
import { ListToolbar, useListView } from '../ui/listView';
import { DailyChart } from './costs/DailyChart';
import {
  DEFAULT_SORT,
  efficiencyText,
  EXPORT_FIELDS,
  partsOf,
  pricesText,
  SORT_FIELDS,
} from './costs/model';
import { NamespaceDetail } from './costs/NamespaceDetail';
import { useCosts } from './costs/useCosts';
import { BarChart } from './overview/Charts';

const INSTALL_DOCS = 'https://opencost.io/docs/installation/install';
const PRICES_DOCS = 'https://opencost.io/docs/configuration/on-prem';
const SORTABLE = SORT_FIELDS.map(f => f.key);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export default function Costs() {
  const C = usePalette();
  const cluster = useCluster() ?? '';

  const [period, setPeriod] = React.useState(PERIODS[0].value);
  const [q, setQ] = React.useState('');
  /** The key, not the figures, so an open panel follows a refresh. */
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const panelViable = useSidePanelViable();

  const { snapshot, phase, error, fetching, refresh } = useCosts(cluster, period);
  const report = snapshot?.report ?? null;
  const namespaces = React.useMemo(() => report?.namespaces ?? [], [report]);
  const query = q.trim().toLowerCase();
  const shown = React.useMemo(
    () => namespaces.filter(ns => ns.name.toLowerCase().includes(query)),
    [namespaces, query]
  );
  const list = useListView({
    id: 'costs',
    rows: shown,
    sortFields: SORT_FIELDS,
    defaultSort: DEFAULT_SORT,
  });

  const selected = selectedKey ? namespaces.find(ns => ns.key === selectedKey) ?? null : null;
  const periodLabel = PERIODS.find(p => p.value === period)?.label ?? period;
  const ready = phase === 'ready' && !!report && !!snapshot;
  const empty = ready && report.total === 0 && namespaces.length === 0;

  let summary: React.ReactNode;
  if (fetching) {
    summary = 'Asking OpenCost';
  } else if (phase === 'not-installed') {
    summary = 'OpenCost is not installed on this cluster';
  } else if (ready && !empty) {
    summary = `${plural(namespaces.length, 'namespace')} · ${plural(
      report.days.length,
      'day'
    )} of figures from OpenCost`;
  } else {
    summary = 'What the cluster costs, from OpenCost';
  }

  const amount = (key: keyof CostParts, label: string): Column<Spender> => ({
    key,
    label,
    width: '82px',
    align: 'right',
    render: ns => (
      <Mono C={C} color={ns.costs[key] > 0 ? C.textMuted : C.textDimmer}>
        {ns.costs[key] > 0 ? money(ns.costs[key]) : '—'}
      </Mono>
    ),
  });

  const columns: Column<Spender>[] = [
    {
      key: 'name',
      label: 'Namespace',
      width: 'minmax(140px, 1.6fr)',
      render: ns => (
        <span title={ns.name} style={{ ...CLIP, fontSize: '13.5px', fontWeight: 600, minWidth: 0 }}>
          {ns.name}
        </span>
      ),
    },
    {
      key: 'total',
      label: 'Cost',
      width: '88px',
      align: 'right',
      render: ns => (
        <Mono C={C} color={C.textValue}>
          {money(ns.costs.total)}
        </Mono>
      ),
    },
    {
      key: 'share',
      label: 'Share',
      width: '64px',
      align: 'right',
      render: ns => (
        <Mono C={C} color={C.textMuted} title="Of everything, the unused part included">
          {percent(ns.costs.total, report?.total ?? 0)}
        </Mono>
      ),
    },
    amount('cpu', 'CPU'),
    amount('memory', 'Memory'),
    amount('storage', 'Storage'),
    amount('network', 'Network'),
    {
      key: 'efficiency',
      label: 'In use',
      width: '76px',
      align: 'right',
      render: ns => (
        <Mono
          C={C}
          color={ns.efficiency === null ? C.textDimmer : C.textValue}
          title={
            ns.efficiency === null
              ? 'It asked for no CPU or memory'
              : 'How much it used of the CPU and memory it asked for'
          }
        >
          {efficiencyText(ns.efficiency)}
        </Mono>
      ),
    },
  ];

  const installed = phase !== 'not-installed' && phase !== 'forbidden';
  const actions = installed ? (
    <>
      <SearchBox C={C} value={q} onChange={setQ} placeholder="Filter namespaces" />
      <FilterSelect C={C} value={period} onChange={setPeriod} options={PERIODS} label="Period" />
      {!fetching && (
        <GhostButton C={C} onClick={refresh} title="Ask OpenCost again">
          Refresh
        </GhostButton>
      )}
    </>
  ) : null;

  let body: React.ReactNode;
  if (phase === 'loading') {
    body = (
      <Notice C={C} title="Working out the costs" busy>
        OpenCost adds the period up day by day, so a month can take a minute. The result is kept
        while you move around the plugin.
      </Notice>
    );
  } else if (phase === 'not-installed') {
    body = (
      <Notice C={C} title="OpenCost is not installed on this cluster">
        This page shows what OpenCost works out: it watches what every workload uses and puts a
        price on it. EvoCloud can install it for you. It also needs Prometheus.
        <div style={{ marginTop: '10px' }}>
          <a
            href={INSTALL_DOCS}
            target="_blank"
            rel="noreferrer noopener"
            style={{ color: C.link }}
          >
            OpenCost installation guide ↗
          </a>
        </div>
      </Notice>
    );
  } else if (phase === 'forbidden') {
    body = (
      <Notice C={C} title="Not allowed to read the costs">
        Your account must be able to list <Code>services</Code> and to get{' '}
        <Code>services/proxy</Code> in OpenCost’s namespace.
      </Notice>
    );
  } else if (phase === 'not-answering') {
    body = (
      <Notice C={C} title="OpenCost is installed but not answering">
        Its pod may still be starting, or be failing. If it keeps restarting, it usually cannot
        reach Prometheus.
        <div style={{ marginTop: '10px' }}>
          <Code>{error}</Code>
        </div>
      </Notice>
    );
  } else if (phase === 'error' || !ready) {
    body = (
      <Notice C={C} title="OpenCost could not work out the costs">
        {error}
      </Notice>
    );
  } else if (empty) {
    body = (
      <Notice C={C} title="No figures for this period">
        OpenCost is running but has nothing for “{periodLabel}”. If it was only just installed, give
        it an hour. If it stays empty, check that it can reach Prometheus.
      </Notice>
    );
  } else {
    const unused = report.idle + report.unusedDisks;
    const biggest = namespaces[0];
    body = (
      <>
        <div
          role="note"
          style={{
            marginBottom: '16px',
            padding: '9px 12px',
            border: `1px solid ${C.goldBorder}`,
            borderRadius: '8px',
            background: C.goldSoft,
            fontSize: '12.5px',
            lineHeight: 1.5,
            color: C.textMuted,
          }}
        >
          {pricesText(snapshot.prices)}
          {snapshot.prices.kind === 'built-in' && (
            <>
              {' '}
              <a
                href={PRICES_DOCS}
                target="_blank"
                rel="noreferrer noopener"
                style={{ color: C.link }}
              >
                How to set your own prices ↗
              </a>
            </>
          )}
        </div>

        <StatGrid
          C={C}
          min="220px"
          stats={[
            { label: 'Cost', value: money(report.total), sub: periodLabel.toLowerCase() },
            {
              label: 'A month at this rate',
              value: report.monthly === null ? '—' : money(report.monthly),
              sub: report.monthly === null ? 'needs a few hours of figures' : 'if nothing changes',
            },
            {
              label: 'Not used',
              value: money(unused),
              sub:
                report.unusedDisks > 0
                  ? `${money(report.unusedDisks)} on unused disks`
                  : 'idle server capacity',
              ratio: { value: unused, total: report.total, of: 'not used' },
            },
            {
              label: 'Biggest spender',
              value: biggest ? money(biggest.costs.total) : '—',
              sub: biggest?.name,
            },
          ]}
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))',
            gap: '12px',
            marginBottom: '26px',
          }}
        >
          <Panel C={C} caption="Cost per day">
            <div style={{ padding: '14px' }}>
              <DailyChart C={C} days={report.days} />
            </div>
          </Panel>
          <Panel C={C} caption="What the namespaces spend it on">
            <div style={{ padding: '14px' }}>
              <BarChart C={C} rows={partsOf(report.used)} unit="dollar" format={money} />
            </div>
          </Panel>
        </div>

        <ListToolbar
          C={C}
          list={list}
          shown={shown.length}
          total={namespaces.length}
          noun="namespaces"
          onClearFilters={query ? () => setQ('') : undefined}
          sortFields={SORT_FIELDS}
          exportFields={EXPORT_FIELDS}
          exportName={`Costs ${periodLabel}`}
          views={false}
        />
        {shown.length === 0 ? (
          <Notice C={C} title="No namespaces match" />
        ) : (
          <DataTable
            C={C}
            columns={columns}
            rows={list.sorted}
            rowKey={ns => ns.key}
            sort={list.sort}
            onSort={list.sortBy}
            sortable={SORTABLE}
            onRowClick={panelViable ? ns => setSelectedKey(ns.key) : undefined}
            rowLabel={ns => ns.name}
          />
        )}
      </>
    );
  }

  return (
    <EvoPage section="Costs" title="Costs" summary={summary} actions={actions}>
      {body}

      <SidePanel
        C={C}
        open={!!selected}
        title={selected?.name ?? ''}
        subtitle={selected && periodLabel}
        onClose={() => setSelectedKey(null)}
      >
        {selected && snapshot && (
          <div style={{ padding: '16px' }}>
            <NamespaceDetail
              C={C}
              spender={selected}
              at={snapshot.at}
              period={period}
              readAt={snapshot.readAt}
            />
          </div>
        )}
      </SidePanel>
    </EvoPage>
  );
}
