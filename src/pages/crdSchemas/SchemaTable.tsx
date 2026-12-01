/**
 * The schema list view.
 *
 * Built on the generic {@link DataTable} rather than a hand-rolled grid: the
 * catalog's table predates that helper and carries its own tracks, but there is
 * no reason for a second one to. Nothing here decides layout — only which
 * columns exist and what goes in them.
 *
 * One row per kind, its versions as chips — see SchemaCard.tsx.
 *
 * The API group and project columns appear only when the list is not grouped
 * by that field: under a heading that already names it, repeating it down
 * every row would spend a wide column on the one value that cannot vary.
 */
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { EvoCloudPalette } from '../../palette';
import {
  age,
  Chip,
  CLIP,
  Column,
  DataTable,
  Mono,
  NUMERIC,
  openInPanel,
  Pill,
} from '../../ui/chrome';
import { groupLabel, KindView } from './model';
import { TypePill, VersionChips } from './SchemaCard';

export function SchemaTable({
  C,
  schemas,
  href,
  onOpen,
  showGroup = false,
  showProject = false,
  sort,
  onSort,
  sortable,
}: {
  C: EvoCloudPalette;
  schemas: KindView[];
  href: (kind: KindView, version: string) => string;
  /**
   * Given, a plain click anywhere on a row (the kind link included) opens the
   * side panel, on the version clicked or else the one the kind opens on. The
   * kind stays a real link, so ctrl/cmd-click still opens the full page in a
   * new tab.
   */
  onOpen?: (kind: KindView, version: string) => void;
  /** Adds an API group column, for a list not grouped under API group headings. */
  showGroup?: boolean;
  /** Adds a project column, for a list not grouped under project headings. */
  showProject?: boolean;
  sort?: { key: string; dir: 'asc' | 'desc' };
  onSort?: (key: string) => void;
  sortable?: string[];
}) {
  const projectColumn: Column<KindView> = {
    key: 'project',
    label: 'Project',
    width: 'minmax(110px, 0.9fr)',
    render: s => (
      <span
        style={{ ...CLIP, fontSize: '12.5px', color: C.textMuted }}
        title={s.source ?? undefined}
      >
        {s.project}
      </span>
    ),
  };

  const groupColumn: Column<KindView> = {
    key: 'group',
    label: 'API group',
    width: 'minmax(140px, 1.1fr)',
    render: s => (
      <Mono C={C} color={C.textMuted} title={groupLabel(s.group)}>
        {groupLabel(s.group)}
      </Mono>
    ),
  };

  const columns: Column<KindView>[] = [
    {
      key: 'kind',
      label: 'Kind',
      width: 'minmax(150px, 1.4fr)',
      render: s => (
        <RouterLink
          to={href(s, s.version)}
          onClick={openInPanel(onOpen && (() => onOpen(s, s.version)))}
          style={{ ...CLIP, fontSize: '13px', fontWeight: 600 }}
        >
          {s.kind}
        </RouterLink>
      ),
    },
    {
      key: 'type',
      label: 'Type',
      width: '104px',
      render: s => <TypePill C={C} type={s.type} />,
    },
    ...(showProject ? [projectColumn] : []),
    ...(showGroup ? [groupColumn] : []),
    {
      key: 'version',
      label: 'Versions',
      width: 'minmax(96px, 150px)',
      render: s => (
        <VersionChips
          C={C}
          kind={s}
          href={version => href(s, version)}
          onOpen={onOpen && (version => onOpen(s, version))}
        />
      ),
    },
    {
      key: 'scope',
      label: 'Scope',
      width: '108px',
      // One tone for both scopes — see the note in SchemaCard.tsx.
      render: s => (
        <Pill fg={C.accent} bg={C.accentSoft} border={C.accentBorder}>
          {s.namespaced ? 'Namespaced' : 'Cluster'}
        </Pill>
      ),
    },
    {
      key: 'shortNames',
      label: 'Short names',
      width: 'minmax(110px, 1fr)',
      render: s =>
        s.shortNames.length > 0 ? (
          <>
            {s.shortNames.map(short => (
              <Chip C={C} key={short} title={`kubectl get ${short}`}>
                {short}
              </Chip>
            ))}
          </>
        ) : (
          <Mono C={C} color={C.textDimmer}>
            —
          </Mono>
        ),
    },
    {
      key: 'fields',
      label: 'Fields',
      width: '76px',
      align: 'right',
      render: s => (
        <span style={{ ...NUMERIC, fontSize: '12px', color: C.textMuted }}>
          {/* A built-in's schema loads when it is opened. */}
          {s.builtin ? '—' : s.fieldCount}
        </span>
      ),
    },
    {
      key: 'age',
      label: 'Installed',
      width: '84px',
      align: 'right',
      render: s => (
        <Mono C={C} title={s.created ?? undefined}>
          {age(s.created)}
        </Mono>
      ),
    },
  ];

  return (
    <DataTable
      C={C}
      columns={columns}
      rows={schemas}
      rowKey={s => s.key}
      sort={sort}
      onSort={onSort}
      sortable={sortable}
      onRowClick={onOpen && (s => onOpen(s, s.version))}
      rowLabel={s => s.kind}
    />
  );
}
