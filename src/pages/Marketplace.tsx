/**
 * SaaS Marketplace — the apps EvoCloud packages, to browse and install.
 *
 * Answers what there is, what each one does, and whether the cluster has it
 * already. Installing is a command to copy; see marketplace/AppDetail.tsx.
 *
 * This file is composition only. The apps, and how one is recognised on the
 * cluster, are in k8s/appCatalog.ts; arranging them is in marketplace/model.ts.
 */
import { useCluster } from '@kinvolk/headlamp-plugin/lib/k8s';
import React from 'react';
import {
  Chip,
  CLIP,
  Column,
  DataTable,
  EvoPage,
  FilterSelect,
  FolderIcon,
  Mono,
  Notice,
  Pill,
  RemoteIcon,
  SearchBox,
  SectionHeading,
  SidePanel,
  Spinner,
  usePalette,
  useSidePanelViable,
} from '../ui/chrome';
import { ListToolbar, useListView } from '../ui/listView';
import { AppDetail } from './marketplace/AppDetail';
import { AppTile } from './marketplace/AppTile';
import {
  AppView,
  categoryOptions,
  DEFAULT_SORT,
  EXPORT_FIELDS,
  GROUP_FIELDS,
  installedText,
  isInstalled,
  logoTile,
  logoUrl,
  matchesApp,
  SORT_FIELDS,
  viewsOf,
} from './marketplace/model';
import { useCatalog } from './marketplace/useCatalog';
import { useInstalled } from './marketplace/useInstalled';

const readable = (day: string) =>
  new Date(day).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

export default function Marketplace() {
  const C = usePalette();
  const cluster = useCluster() ?? '';

  const [q, setQ] = React.useState('');
  const [category, setCategory] = React.useState('all');
  const [state, setState] = React.useState('all');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [closed, setClosed] = React.useState<Record<string, boolean>>({});
  const panelViable = useSidePanelViable();

  const { apps, updated, state: listState } = useCatalog();
  const categories = React.useMemo(() => categoryOptions(apps), [apps]);
  const { workloads, error, loading } = useInstalled(cluster);
  const views = React.useMemo(() => viewsOf(apps, workloads), [apps, workloads]);
  const shown = React.useMemo(
    () => views.filter(v => matchesApp(v, { query: q, category, state })),
    [views, q, category, state]
  );
  const filtering = !!q.trim() || category !== 'all' || state !== 'all';
  const clearFilters = () => {
    setQ('');
    setCategory('all');
    setState('all');
  };

  const list = useListView({
    id: 'marketplace',
    rows: shown,
    sortFields: SORT_FIELDS,
    groupFields: GROUP_FIELDS,
    defaultSort: DEFAULT_SORT,
    defaultGroup: 'category',
  });

  const here = views.filter(isInstalled).length;
  const selected = selectedId ? views.find(v => v.app.id === selectedId) ?? null : null;
  const open = (view: AppView) => setSelectedId(view.app.id);

  const columns: Column<AppView>[] = [
    {
      key: 'name',
      label: 'App',
      width: 'minmax(160px, 1fr)',
      render: v => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <RemoteIcon
            C={C}
            src={logoUrl(v.app)}
            name={v.app.name}
            size={28}
            tile={logoTile(v.app)}
          />
          <span title={v.app.name} style={{ ...CLIP, fontSize: '13.5px', fontWeight: 600 }}>
            {v.app.name}
          </span>
        </div>
      ),
    },
    {
      key: 'about',
      label: 'What it is',
      width: 'minmax(180px, 2fr)',
      render: v => (
        <span
          title={v.app.description}
          style={{ ...CLIP, fontSize: '12.5px', color: C.textMuted, minWidth: 0 }}
        >
          {v.app.description}
        </span>
      ),
    },
    {
      key: 'version',
      label: 'Version',
      width: '110px',
      render: v => (
        <Mono C={C} color={C.textValue} title={v.app.version ?? undefined}>
          {v.app.version ?? 'latest'}
        </Mono>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      width: '170px',
      render: v => (
        <Chip C={C} title={v.app.categories.join(', ')}>
          {v.app.categories[0]}
        </Chip>
      ),
    },
    {
      key: 'state',
      label: 'Here',
      width: 'minmax(80px, 150px)',
      render: v =>
        isInstalled(v) ? (
          <Pill fg={C.healthy} bg={C.healthySoft} border={C.healthyBorder} title={installedText(v)}>
            {installedText(v)}
          </Pill>
        ) : loading ? (
          <Spinner C={C} size={12} />
        ) : (
          <Mono C={C} color={C.textDimmer}>
            {v.installed ? '—' : '?'}
          </Mono>
        ),
    },
  ];

  let onCluster = `${here} on this cluster`;
  if (loading) {
    onCluster = 'checking this cluster';
  } else if (error) {
    onCluster = 'this cluster could not be checked';
  }

  const actions = (
    <>
      <SearchBox C={C} value={q} onChange={setQ} placeholder="Search apps" />
      <FilterSelect
        C={C}
        value={category}
        onChange={setCategory}
        options={categories}
        label="Filter by category"
        icon={<FolderIcon size={14} stroke={C.textDim} />}
      />
      {workloads && (
        <FilterSelect
          C={C}
          value={state}
          onChange={setState}
          options={[
            { value: 'all', label: 'Installed or not' },
            { value: 'installed', label: `Installed (${here})` },
            { value: 'missing', label: `Not installed (${views.length - here})` },
          ]}
          label="Filter by installed"
        />
      )}
    </>
  );

  return (
    <EvoPage
      section="SaaS Marketplace"
      title="SaaS Marketplace"
      summary={
        <span title={error ?? undefined}>
          {apps.length} apps packaged by EvoCloud · {loading && <Spinner size={11} />} {onCluster} ·{' '}
          {listState === 'asking' ? (
            <>
              <Spinner size={11} /> looking for newer apps
            </>
          ) : listState === 'latest' ? (
            <span title={`The apps were last changed on ${readable(updated)}.`}>up to date</span>
          ) : (
            <span title="GitHub could not be reached, so there may be newer apps and versions.">
              saved list from {readable(updated)}
            </span>
          )}
        </span>
      }
      actions={actions}
    >
      <ListToolbar
        C={C}
        list={list}
        shown={shown.length}
        total={views.length}
        noun="apps"
        onClearFilters={filtering ? clearFilters : undefined}
        sortFields={SORT_FIELDS}
        groupFields={GROUP_FIELDS}
        exportFields={EXPORT_FIELDS}
        exportName="EvoCloud apps"
      />

      {shown.length === 0 && (
        <Notice C={C} title="No apps match">
          Try another word, or clear the filters.
        </Notice>
      )}

      {list.groups.map(group => (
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
                  gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
                  gap: '12px',
                }}
              >
                {group.rows.map(v => (
                  <AppTile
                    key={v.app.id}
                    C={C}
                    view={v}
                    onOpen={panelViable ? () => open(v) : undefined}
                  />
                ))}
              </div>
            ) : (
              <DataTable
                C={C}
                columns={columns}
                rows={group.rows}
                rowKey={v => v.app.id}
                sort={list.sort}
                onSort={list.sortBy}
                sortable={SORT_FIELDS.map(f => f.key)}
                onRowClick={panelViable ? open : undefined}
                rowLabel={v => v.app.name}
              />
            ))}
        </section>
      ))}

      <SidePanel
        C={C}
        open={!!selected}
        title={selected?.app.name ?? ''}
        subtitle={selected && (selected.app.version ? `Version ${selected.app.version}` : 'Latest')}
        onClose={() => setSelectedId(null)}
      >
        {selected && (
          <div style={{ padding: '16px' }}>
            <AppDetail C={C} view={selected} />
          </div>
        )}
      </SidePanel>
    </EvoPage>
  );
}
