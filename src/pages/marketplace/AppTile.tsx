/** One app as a card: what it is, and whether the cluster has it. */
import React from 'react';
import { EvoCloudPalette } from '../../palette';
import { Chip, CLIP, MONO, openOnClick, Pill, RemoteIcon } from '../../ui/chrome';
import { AppView, installedText, isInstalled, logoTile, logoUrl } from './model';

export function AppTile({
  C,
  view,
  onOpen,
}: {
  C: EvoCloudPalette;
  view: AppView;
  onOpen?: () => void;
}) {
  const { app } = view;
  return (
    <div
      className="evo-card"
      {...(onOpen ? openOnClick(onOpen, app.name) : {})}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '14px',
        background: C.surface,
        border: `1px solid ${C.border}`,
        borderRadius: '10px',
        cursor: onOpen ? 'pointer' : undefined,
        transition: 'border-color 140ms ease, background 140ms ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '11px', minWidth: 0 }}>
        <RemoteIcon C={C} src={logoUrl(app)} name={app.name} size={38} tile={logoTile(app)} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ ...CLIP, fontSize: '14.5px', fontWeight: 600 }} title={app.name}>
            {app.name}
          </div>
          <div
            style={{ marginTop: '3px', fontSize: '11px', fontFamily: MONO, color: C.textDimmer }}
          >
            {app.version ?? 'latest'}
          </div>
        </div>
      </div>

      <p
        title={app.description}
        style={{
          display: '-webkit-box',
          WebkitLineClamp: 3,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          margin: 0,
          flex: 1,
          fontSize: '12.5px',
          lineHeight: 1.4,
          color: C.textMuted,
        }}
      >
        {app.description}
      </p>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          flexWrap: 'wrap',
          paddingTop: '10px',
          borderTop: `1px solid ${C.dividerSoft}`,
        }}
      >
        {app.categories.map(category => (
          <Chip C={C} key={category}>
            {category}
          </Chip>
        ))}
        <span style={{ flex: 1 }} />
        {isInstalled(view) && (
          <Pill fg={C.healthy} bg={C.healthySoft} border={C.healthyBorder}>
            {installedText(view)}
          </Pill>
        )}
      </div>
    </div>
  );
}
