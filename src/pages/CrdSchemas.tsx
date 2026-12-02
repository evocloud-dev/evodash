/**
 * Schema Catalog — every custom resource contract the cluster will accept.
 *
 * The same furniture as App Endpoints, over a different collection: projects
 * (the tool that installed the CRDs) take the place of catalog groups, and a
 * kind takes the place of an application. Reading it that way is the point —
 * someone who has used one page already knows how to use this one.
 *
 * Read live from the CustomResourceDefinitions themselves rather than from
 * generated files, so a CRD upgraded this morning is described correctly this
 * afternoon and a cluster with a CRD nobody documented still shows up here.
 *
 * This file is composition only. Shaping and filtering is in crdSchemas/model.ts
 * and k8s/crdSchema.ts; drawing is in crdSchemas/SchemaCard.tsx and
 * crdSchemas/SchemaTable.tsx.
 */
import { K8s } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import {
  EvoPage,
  FilterSelect,
  FolderIcon,
  isForbidden,
  MONO,
  Notice,
  queryError,
  SearchBox,
  SectionHeading,
  SidePanel,
  usePalette,
  useSidePanelViable,
} from '../ui/chrome';
import { ListToolbar, useListView } from '../ui/listView';
import CrdSchemaDetail from './CrdSchemaDetail';
import {
  buildBuiltinViews,
  buildKindViews,
  buildSchemaViews,
  DEFAULT_SORT,
  EXPORT_FIELDS,
  GROUP_FIELDS,
  groupsOf,
  KIND_TYPE_LABEL,
  KindType,
  matchesFilters,
  orderSchemas,
  projectsOf,
  ScopeFilter,
  SORT_FIELDS,
} from './crdSchemas/model';
import { schemaURL } from './crdSchemas/routes';
import { runningVersions } from './crdSchemas/runningVersions';
import { SchemaCard } from './crdSchemas/SchemaCard';
import { SchemaTable } from './crdSchemas/SchemaTable';
import { useBuiltinResources, useWorkloads } from './crdSchemas/useBuiltins';

const ScopeIcon = ({ stroke }: { stroke: string }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke={stroke}
    strokeWidth="1.9"
    strokeLinejoin="round"
  >
    <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
    <path d="M8 8h8v8H8z" />
  </svg>
);

const SORTABLE = SORT_FIELDS.map(f => f.key);
const KIND_TYPES: KindType[] = ['crd', 'builtin', 'addon'];

export interface CrdSchemasProps {
  view?: 'grid' | 'list';
}

export default function CrdSchemas({ view: viewProp = 'grid' }: CrdSchemasProps) {
  const C = usePalette();

  const [q, setQ] = React.useState('');
  const [projectFilter, setProjectFilter] = React.useState('all');
  const [typeFilter, setTypeFilter] = React.useState('all');
  const [groupFilter, setGroupFilter] = React.useState('all');
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [closed, setClosed] = React.useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  /**
   * The schema shown in the side panel, or null for none.
   *
   * Held here rather than in the URL: the panel is a way of looking at one row
   * of this list without leaving it, so it deliberately has no address. The
   * detail route stays registered and every link still points at it, which is
   * what a shared link, a new tab and a narrow screen all fall back to.
   */
  const [selected, setSelected] = React.useState<{
    crdName: string;
    version: string;
    kind: string;
  } | null>(null);
  const panelViable = useSidePanelViable();

  // No refetchInterval, so Headlamp watches the list over its websocket and a
  // newly installed operator appears without the page being reloaded.
  const crdQuery = K8s.ResourceClasses.CustomResourceDefinition.useList();

  // Every CRD's schema is walked to count its fields, which is the one
  // expensive thing this page does — memoised on the items so it happens per
  // change rather than per keystroke in the filter box.
  const crdSchemas = React.useMemo(() => buildSchemaViews(crdQuery.items), [crdQuery.items]);

  // Pod, Deployment and the rest of what the API server serves without a CRD.
  // Read from discovery after the CRDs, so the page never waits on it; their
  // schemas load only when one is opened.
  const builtins = useBuiltinResources();
  const schemas = React.useMemo(() => {
    const crdGroups = new Set(crdSchemas.map(s => s.group));
    return [
      ...crdSchemas,
      ...buildBuiltinViews(builtins.resources, builtins.kubernetesVersion, crdGroups),
    ];
  }, [crdSchemas, builtins.resources, builtins.kubernetesVersion]);

  // One entry per kind, its versions folded in — what the list shows.
  const kinds = React.useMemo(() => buildKindViews(schemas), [schemas]);
  const projects = React.useMemo(() => projectsOf(kinds), [kinds]);
  // Projects whose CRDs record no version get one from the programs they run,
  // so the workloads are only read when there is such a project.
  const unversioned = React.useMemo(
    () =>
      Array.from(projects.values())
        .filter(p => !p.version)
        .map(p => p.name),
    [projects]
  );
  const workloads = useWorkloads(unversioned.length > 0);
  const running = React.useMemo(
    () => runningVersions(unversioned, workloads),
    [unversioned, workloads]
  );
  const groupNames = React.useMemo(() => groupsOf(schemas), [schemas]);

  // By kind: the tie-break for whatever the reader sorts by.
  const ordered = React.useMemo(() => orderSchemas(kinds), [kinds]);
  const query = q.trim().toLowerCase();
  const shownKinds = React.useMemo(
    () =>
      ordered.filter(s =>
        matchesFilters(s, {
          query,
          project: projectFilter,
          type: typeFilter,
          group: groupFilter,
          scope: scopeFilter,
        })
      ),
    [ordered, query, projectFilter, typeFilter, groupFilter, scopeFilter]
  );
  const shown = shownKinds.length;

  const filtering =
    !!query ||
    projectFilter !== 'all' ||
    typeFilter !== 'all' ||
    groupFilter !== 'all' ||
    scopeFilter !== 'all';
  const clearFilters = () => {
    setQ('');
    setProjectFilter('all');
    setTypeFilter('all');
    setGroupFilter('all');
    setScopeFilter('all');
  };

  const list = useListView({
    // A new id, not the old 'schema-catalog': the rows changed from versions to
    // kinds, and a remembered "group by API group" would hide the project view.
    id: 'schema-catalog-kinds',
    rows: shownKinds,
    sortFields: SORT_FIELDS,
    groupFields: GROUP_FIELDS,
    defaultSort: DEFAULT_SORT,
    defaultView: viewProp,
    // Under project headings: the tool that installed them is what people look for.
    defaultGroup: 'project',
  });
  const view = list.view;
  const groupedByApiGroup = list.group === 'group';
  const groupedByProject = list.group === 'project';
  const openVersion = (crdName: string, kind: string, version: string) =>
    setSelected({ crdName, version, kind });

  const error = queryError(crdQuery);

  let body: React.ReactNode;
  if (crdQuery.isLoading) {
    body = (
      <Notice C={C} busy title="Loading schemas">
        Reading CustomResourceDefinitions from the cluster.
      </Notice>
    );
  } else if (isForbidden(error)) {
    // Actionable, and the only error here that is about the user rather than
    // the cluster. Listing CRDs is cluster-scoped, so a namespace-bound role
    // reaches this page and can read nothing on it.
    body = (
      <Notice C={C} title="Not allowed to list CustomResourceDefinitions">
        Reading schemas needs cluster-scoped list access on
        customresourcedefinitions.apiextensions.k8s.io.
      </Notice>
    );
  } else if (error) {
    body = (
      <Notice C={C} title="Could not load schemas">
        {error.message || String(error)}
      </Notice>
    );
  } else if (schemas.length === 0) {
    body = builtins.loading ? (
      <Notice C={C} busy title="Loading schemas">
        Reading the kinds the API server serves.
      </Notice>
    ) : (
      <Notice C={C} title="No schemas on this cluster">
        No custom resource definitions, and the API server's kinds could not be read
        {builtins.error ? `: ${builtins.error}` : '.'}
      </Notice>
    );
  } else {
    const toolbar = (
      <ListToolbar
        C={C}
        list={list}
        shown={shown}
        total={kinds.length}
        noun="kinds"
        onClearFilters={filtering ? clearFilters : undefined}
        sortFields={SORT_FIELDS}
        groupFields={GROUP_FIELDS}
        exportFields={EXPORT_FIELDS}
        exportName="Schema catalog"
      />
    );
    const groups = shown === 0 ? [] : list.groups.map(g => ({ name: g.name, schemas: g.rows }));
    body = (
      <>
        {toolbar}
        {groups.length === 0 && (
          <Notice C={C} title={query ? `No kinds match “${q}”` : 'No kinds in this selection'} />
        )}
        {groups.map(g => {
          const open = !closed[g.name];
          // The project's release beside its heading, as Flux's catalog badges it.
          const recorded = groupedByProject ? projects.get(g.name)?.version : null;
          const fromRunning = groupedByProject && !recorded ? running.get(g.name) : undefined;
          const projectVersion = recorded || fromRunning?.version;
          const versionTitle = fromRunning
            ? `${g.name} ${fromRunning.version}, read from ${fromRunning.from}. Its CRDs record no version.`
            : `${g.name} ${projectVersion}, as its CRDs record it`;
          return (
            <section key={g.name || 'all'} style={{ marginBottom: '26px' }}>
              {list.grouped && (
                <SectionHeading
                  C={C}
                  label={g.name}
                  count={g.schemas.length}
                  open={open}
                  onToggle={() => setClosed(s => ({ ...s, [g.name]: !s[g.name] }))}
                  right={
                    projectVersion ? (
                      <span
                        title={versionTitle}
                        style={{
                          fontSize: '11px',
                          fontFamily: MONO,
                          color: C.accent,
                          background: C.accentSoft,
                          border: `1px solid ${C.accentBorder}`,
                          borderRadius: '5px',
                          padding: '1px 7px',
                        }}
                      >
                        {projectVersion}
                      </span>
                    ) : undefined
                  }
                />
              )}
              {open &&
                (view === 'grid' ? (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(268px, 1fr))',
                      gap: '12px',
                    }}
                  >
                    {g.schemas.map(schema => (
                      <SchemaCard
                        key={schema.key}
                        C={C}
                        schema={schema}
                        href={version => schemaURL(schema.crdName, version)}
                        onOpen={
                          panelViable
                            ? version => openVersion(schema.crdName, schema.kind, version)
                            : undefined
                        }
                        expanded={!!expanded[schema.key]}
                        onToggle={() => setExpanded(s => ({ ...s, [schema.key]: !s[schema.key] }))}
                      />
                    ))}
                  </div>
                ) : (
                  <SchemaTable
                    C={C}
                    schemas={g.schemas}
                    href={(s, version) => schemaURL(s.crdName, version)}
                    onOpen={
                      panelViable
                        ? (s, version) => openVersion(s.crdName, s.kind, version)
                        : undefined
                    }
                    showGroup={!groupedByApiGroup}
                    showProject={!groupedByProject}
                    sort={list.sort}
                    onSort={list.sortBy}
                    sortable={SORTABLE}
                  />
                ))}
            </section>
          );
        })}
      </>
    );
  }

  return (
    <EvoPage
      section="Schema Catalog"
      title="Schema Catalog"
      summary={
        filtering
          ? `${shown} of ${kinds.length} kinds match`
          : `${projects.size} projects · ${kinds.length} kinds · ${schemas.length} schemas${
              builtins.loading
                ? ' · loading built-in kinds'
                : builtins.error
                ? ' · built-in kinds unavailable'
                : ''
            }`
      }
      actions={
        <>
          <SearchBox C={C} value={q} onChange={setQ} placeholder="Filter kinds and projects" />
          <FilterSelect
            C={C}
            value={projectFilter}
            onChange={setProjectFilter}
            label="Filter by project"
            icon={<FolderIcon size={14} stroke={C.textDim} />}
            options={[
              { value: 'all', label: 'All projects' },
              ...Array.from(projects.values()).map(p => ({
                value: p.name,
                label: `${p.name} (${p.kinds})`,
              })),
            ]}
          />
          <FilterSelect
            C={C}
            value={typeFilter}
            onChange={setTypeFilter}
            label="Filter by type"
            icon={<ScopeIcon stroke={C.textDim} />}
            options={[
              { value: 'all', label: 'All types' },
              ...KIND_TYPES.map(type => ({
                value: type,
                label: `${KIND_TYPE_LABEL[type]} (${kinds.filter(k => k.type === type).length})`,
              })),
            ]}
          />
          <FilterSelect
            C={C}
            value={groupFilter}
            onChange={setGroupFilter}
            label="Filter by API group"
            icon={<FolderIcon size={14} stroke={C.textDim} />}
            options={[
              { value: 'all', label: 'All API groups' },
              ...groupNames.map(name => ({
                value: name,
                label: `${name} (${kinds.filter(s => s.group === name).length})`,
              })),
            ]}
          />
          <FilterSelect
            C={C}
            value={scopeFilter}
            onChange={v => setScopeFilter(v as ScopeFilter)}
            label="Filter by scope"
            icon={<ScopeIcon stroke={C.textDim} />}
            options={[
              { value: 'all', label: 'All scopes' },
              { value: 'namespaced', label: 'Namespaced' },
              { value: 'cluster', label: 'Cluster' },
            ]}
          />
        </>
      }
    >
      {body}
      <SidePanel
        C={C}
        open={!!selected}
        title={selected?.kind ?? ''}
        subtitle={selected && `${selected.crdName} · ${selected.version}`}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <CrdSchemaDetail
            embedded
            name={selected.crdName}
            version={selected.version}
            // Switching version inside the panel must not navigate the list
            // behind it — that is the whole point of opening here.
            onVersionChange={version => setSelected(sel => sel && { ...sel, version })}
          />
        )}
      </SidePanel>
    </EvoPage>
  );
}
