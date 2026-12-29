/**
 * One database as a card, for the grid view.
 *
 * Built like the other cards in the plugin: the whole card opens the side
 * panel, the facts sit in the middle, and a sunken footer says where it lives
 * and how old it is.
 */
import React from 'react';
import { readyTone } from '../../k8s/conditions';
import { Database } from '../../k8s/databases';
import { EvoCloudPalette } from '../../palette';
import { age, Chip, CLIP, Dot, MONO, NUMERIC, openOnClick, Pill } from '../../ui/chrome';
import { copiesText, copiesTitle } from './model';

function Fact({
  C,
  label,
  title,
  children,
}: {
  C: EvoCloudPalette;
  label: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <span style={{ fontSize: '11px', fontFamily: MONO, color: C.textDim, whiteSpace: 'nowrap' }}>
        {label}
      </span>
      <span
        title={title}
        style={{ ...CLIP, ...NUMERIC, fontFamily: MONO, fontSize: '12px', color: C.textValue }}
      >
        {children}
      </span>
    </>
  );
}

export function DatabaseCard({
  C,
  db,
  onOpen,
}: {
  C: EvoCloudPalette;
  db: Database;
  /** Given, the whole card opens the side panel. */
  onOpen?: () => void;
}) {
  const tone = readyTone(C, db.health.state);
  const note = db.health.message ?? db.health.label;

  return (
    <div
      className="evo-card"
      {...(onOpen ? openOnClick(onOpen, db.name) : {})}
      style={{
        display: 'flex',
        flexDirection: 'column',
        cursor: onOpen ? 'pointer' : undefined,
        background: C.surface,
        border: `1px solid ${C.border}`,
        borderRadius: '10px',
        overflow: 'hidden',
        transition: 'border-color 140ms ease, background 140ms ease',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          minWidth: 0,
          padding: '13px 14px 10px',
        }}
      >
        <Dot color={tone.fg} title={note} size={7} />
        <span
          title={db.name}
          style={{ ...CLIP, flex: 1, fontSize: '14.5px', fontWeight: 600, minWidth: 0 }}
        >
          {db.name}
        </span>
        <Pill fg={C.accent} bg={C.accentSoft} border={C.accentBorder}>
          {db.engine}
        </Pill>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'auto minmax(0, 1fr)',
          gap: '7px 12px',
          alignItems: 'baseline',
          padding: '2px 14px 13px',
          flex: 1,
          alignContent: 'start',
        }}
      >
        <Fact C={C} label="status" title={note}>
          <span style={{ fontWeight: 600, color: tone.fg }}>{db.health.label}</span>
          {db.health.message && db.health.state !== 'ready' && (
            <span style={{ marginLeft: '7px', fontSize: '11.5px', color: C.textDimmer }}>
              {db.health.message}
            </span>
          )}
        </Fact>
        <Fact C={C} label="version">
          {db.version ?? '—'}
        </Fact>
        <Fact C={C} label="copies" title={copiesTitle(db)}>
          {copiesText(db)}
        </Fact>
        <Fact C={C} label="storage" title={db.storage?.detail ?? 'The size is not reported'}>
          {db.storage?.label ?? '—'}
        </Fact>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '7px 12px',
          borderTop: `1px solid ${C.divider}`,
          background: C.surfaceSunken,
        }}
      >
        <Chip C={C} title={`Namespace ${db.ns}`}>
          {db.ns}
        </Chip>
        {db.shape && <Chip C={C}>{db.shape}</Chip>}
        <span style={{ flex: 1 }} />
        <span
          title={db.created ?? undefined}
          style={{ ...NUMERIC, fontFamily: MONO, fontSize: '11px', color: C.textDimmer }}
        >
          {age(db.created)}
        </span>
      </div>
    </div>
  );
}
