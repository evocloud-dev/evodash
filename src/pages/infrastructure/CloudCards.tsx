/** The clouds side by side, and under them the accounts of the one being looked at. */
import React from 'react';
import { Provider } from '../../clouds/types';
import { Account } from '../../k8s/cloudKeys';
import { readyTone } from '../../k8s/conditions';
import { EvoCloudPalette } from '../../palette';
import { Pill } from '../../ui/chrome';
import { buttonLook, SideButton } from '../selfCheckout/parts';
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

function stateOf(C: EvoCloudPalette, { accounts, source }: Cloud) {
  if (!accounts) {
    return { label: 'Checking', tone: readyTone(C, 'unknown'), busy: true };
  }
  if (accounts.length === 0) {
    return { label: 'Disconnected', tone: readyTone(C, 'unknown') };
  }
  if (!source || source.problem || accounts.some(a => a.state === 'missing')) {
    return { label: 'Needs attention', tone: readyTone(C, 'failed') };
  }
  return accounts.every(a => a.state === 'unknown')
    ? { label: 'Set up by an admin', tone: readyTone(C, 'unknown') }
    : { label: 'Connected', tone: readyTone(C, 'ready') };
}

/** A card that is picked by a click anywhere on it, except on what there is to do below. */
function PickCard({
  C,
  on,
  onSelect,
  top,
  action,
  children,
}: {
  C: EvoCloudPalette;
  on: boolean;
  onSelect: () => void;
  top: React.ReactNode;
  /** A button of its own. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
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
        onClick={onSelect}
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
        {top}
        {/* Stretches the button over the card. A button cannot hold the one below. */}
        <span style={{ position: 'absolute', inset: 0, borderRadius: '10px' }} />
      </button>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {children}
        {action && <span style={{ position: 'relative', display: 'flex' }}>{action}</span>}
      </div>
    </div>
  );
}

const Words = ({ C, title, detail }: { C: EvoCloudPalette; title: string; detail: string }) => (
  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
    <span style={{ fontSize: '14.5px', fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</span>
    <span style={{ fontSize: '12px', color: C.textMuted, overflowWrap: 'anywhere' }}>{detail}</span>
  </span>
);

const GRID: React.CSSProperties = {
  display: 'grid',
  gap: '12px',
  marginBottom: '26px',
};

export function CloudCards({
  C,
  clouds,
  selected,
  onSelect,
  onConnect,
}: {
  C: EvoCloudPalette;
  clouds: Cloud[];
  /** The id of the one being looked at. */
  selected: string;
  onSelect: (id: string) => void;
  /** Left out when nothing can be set up here. */
  onConnect?: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Cloud"
      style={{ ...GRID, gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))' }}
    >
      {clouds.map(cloud => {
        const { provider, accounts } = cloud;
        const state = stateOf(C, cloud);
        const detail = !accounts?.length
          ? 'No account yet'
          : accounts.length === 1
          ? accounts[0].label
          : `${accounts.length} accounts`;
        return (
          <PickCard
            key={provider.id}
            C={C}
            on={provider.id === selected}
            onSelect={() => onSelect(provider.id)}
            top={
              <>
                <CloudMark provider={provider} />
                <Words C={C} title={provider.name} detail={accounts ? detail : 'Looking'} />
              </>
            }
            action={
              onConnect &&
              accounts?.length === 0 && (
                <SideButton C={C} onClick={() => onConnect(provider.id)}>
                  Connect →
                </SideButton>
              )
            }
          >
            <Pill {...state.tone} busy={state.busy}>
              {state.label}
            </Pill>
          </PickCard>
        );
      })}
    </div>
  );
}

const KEY_STATES: Record<
  Account['state'],
  { label: string; tone: 'ready' | 'failed' | 'unknown' }
> = {
  connected: { label: 'Connected', tone: 'ready' },
  missing: { label: 'Not connected any more', tone: 'failed' },
  unknown: { label: 'Set up by an admin', tone: 'unknown' },
};

/** The accounts of one cloud, and a way to add another. */
export function AccountCards({
  C,
  cloud: { provider, accounts },
  selected,
  counts,
  onSelect,
  onManage,
  onAdd,
}: {
  C: EvoCloudPalette;
  cloud: Cloud;
  /** The id of the one that is ordered on. */
  selected: string;
  /** How much was ordered on each. */
  counts: Record<string, number>;
  onSelect: (id: string) => void;
  /** Both left out when nothing can be set up here. */
  onManage?: (id: string) => void;
  onAdd?: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Account at ${provider.name}`}
      style={{ ...GRID, gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))' }}
    >
      {(accounts ?? []).map(account => {
        const { label, tone } = KEY_STATES[account.state];
        const count = counts[account.id] ?? 0;
        // Its region as well: that can be all that tells two apart.
        const about = [
          account.named ? account.account : null,
          ...Object.values(account.settings),
          count ? `${count} resource(s) ordered` : 'No orders yet.',
        ];
        return (
          <PickCard
            key={account.id}
            C={C}
            on={account.id === selected}
            onSelect={() => onSelect(account.id)}
            top={<Words C={C} title={account.label} detail={about.filter(Boolean).join(' · ')} />}
            action={
              onManage && (
                <SideButton C={C} onClick={() => onManage(account.id)}>
                  {account.state === 'missing' ? 'Connect' : 'Manage'} →
                </SideButton>
              )
            }
          >
            <Pill {...readyTone(C, tone)}>{label}</Pill>
          </PickCard>
        );
      })}
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          style={{
            minHeight: '92px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'transparent',
            border: `1px dashed ${C.borderHover}`,
            borderRadius: '10px',
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          <span className="evo-button" style={buttonLook(C)}>
            + Add another account
          </span>
        </button>
      )}
    </div>
  );
}
