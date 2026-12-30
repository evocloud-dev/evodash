/** The clouds side by side: which is connected, and which one is being looked at. */
import React from 'react';
import { Provider } from '../../clouds/types';
import { readyTone } from '../../k8s/conditions';
import { EvoCloudPalette } from '../../palette';
import { Pill } from '../../ui/chrome';
import { TextButton } from './inputs';
import { Cloud } from './useInfrastructure';

/** The cloud's own logo. On white in both themes, as part of AWS's is nearly black. */
export function CloudMark({
  provider: { logo },
  size = 34,
}: {
  provider: Provider;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      style={{
        flexShrink: 0,
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        background: '#FFFFFF',
        borderRadius: '9px',
        // The white tile would have no edge on a white card.
        boxShadow: logo.fills ? undefined : 'inset 0 0 0 1px rgba(0, 0, 0, 0.14)',
      }}
    >
      <svg
        viewBox={logo.box}
        width={logo.fills ? '100%' : '74%'}
        height={logo.fills ? '100%' : '74%'}
      >
        {logo.paths.map(({ fill, d }) => (
          <path key={d} fill={fill} d={d} />
        ))}
      </svg>
    </span>
  );
}

function stateOf(C: EvoCloudPalette, { connection, source }: Cloud) {
  if (!connection) {
    return { label: 'Checking', tone: readyTone(C, 'unknown'), busy: true };
  }
  if (connection.state === 'missing') {
    return { label: 'Disconnected', tone: readyTone(C, 'unknown') };
  }
  if (!source || source.problem) {
    return { label: 'Needs attention', tone: readyTone(C, 'failed') };
  }
  return connection.state === 'unknown'
    ? { label: 'Set up by an admin', tone: readyTone(C, 'unknown') }
    : { label: 'Connected', tone: readyTone(C, 'ready') };
}

export function CloudCards({
  C,
  clouds,
  selected,
  counts,
  onSelect,
  onManage,
}: {
  C: EvoCloudPalette;
  clouds: Cloud[];
  /** The id of the one being looked at. */
  selected: string;
  /** How much was ordered on each. */
  counts: Record<string, number>;
  onSelect: (id: string) => void;
  /** Left out when nothing can be set up here. */
  onManage?: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Cloud"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
        gap: '12px',
        marginBottom: '26px',
      }}
    >
      {clouds.map(cloud => {
        const { provider, connection } = cloud;
        const on = provider.id === selected;
        const state = stateOf(C, cloud);
        const isNew = connection?.state === 'missing';
        const count = counts[provider.id] ?? 0;
        return (
          <div
            key={provider.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              padding: '14px 16px',
              background: on ? C.goldSoft : C.surface,
              border: `1px solid ${on ? C.goldBorder : C.border}`,
              borderRadius: '10px',
            }}
          >
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(provider.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: 0,
                background: 'transparent',
                border: 0,
                color: C.text,
                fontFamily: 'inherit',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <CloudMark provider={provider} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                <span style={{ fontSize: '14.5px', fontWeight: 600 }}>{provider.name}</span>
                <span style={{ fontSize: '12px', color: C.textMuted, overflowWrap: 'anywhere' }}>
                  {connection?.account ?? (count ? `${count} resource(s) ordered` : 'No orders yet.')}
                </span>
              </span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Pill {...state.tone} busy={state.busy}>
                {state.label}
              </Pill>
              {onManage && connection && (
                <TextButton C={C} onClick={() => onManage(provider.id)}>
                  {isNew ? 'Connect' : 'Manage'} →
                </TextButton>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
