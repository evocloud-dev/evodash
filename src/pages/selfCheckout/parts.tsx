/** Small pieces the form and the order panel share. */
import React from 'react';
import { EvoCloudPalette } from '../../palette';
import { CopyButton, Loading, MONO, Spinner } from '../../ui/chrome';
import { ON_GOLD } from '../../ui/listView';

/** White on it reads well in both themes, which on the palette's own red it does not. */
const DANGER_FILL = '#C93A3A';

/** How a lesser button looks, also for what only looks like one. */
export const buttonLook = (C: EvoCloudPalette, danger = false): React.CSSProperties => ({
  boxSizing: 'border-box',
  // Not as wide as the column it is in.
  width: 'fit-content',
  minHeight: '32px',
  padding: '6px 13px',
  background: danger ? `color-mix(in srgb, ${C.danger} 12%, transparent)` : C.controlActive,
  border: `1px solid ${
    danger ? `color-mix(in srgb, ${C.danger} 55%, transparent)` : C.borderHover
  }`,
  borderRadius: '8px',
  color: danger ? C.danger : C.text,
  fontFamily: 'inherit',
  fontSize: '12.5px',
  fontWeight: 600,
  lineHeight: 1.4,
  textAlign: 'left',
  cursor: 'pointer',
});

/** Any button besides the one main thing to do. */
export const SideButton = ({
  C,
  onClick,
  danger,
  children,
}: {
  C: EvoCloudPalette;
  onClick: () => void;
  /** It takes something away. */
  danger?: boolean;
  children: React.ReactNode;
}) => (
  <button type="button" className="evo-button" onClick={onClick} style={buttonLook(C, danger)}>
    {children}
  </button>
);

/** A button that unfolds what is below it. The arrow is the browser's own. */
export const Unfold = ({ C, children }: { C: EvoCloudPalette; children: React.ReactNode }) => (
  <summary className="evo-button" style={{ ...buttonLook(C), listStylePosition: 'inside' }}>
    {children}
  </summary>
);

export function MainButton({
  C,
  busy = false,
  disabled = false,
  danger = false,
  onClick,
  children,
}: {
  C: EvoCloudPalette;
  /** Working on it: spins, and cannot be pressed again. */
  busy?: boolean;
  disabled?: boolean;
  /** It takes something away. */
  danger?: boolean;
  /** Left out in a form, where the button submits. */
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type={onClick ? 'button' : 'submit'}
      className={busy || disabled ? undefined : 'evo-button'}
      onClick={onClick}
      disabled={busy || disabled}
      aria-busy={busy}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '9px',
        minHeight: '40px',
        padding: '8px 20px',
        background: danger ? DANGER_FILL : C.goldFill,
        border: 0,
        borderRadius: '8px',
        color: danger ? '#FFFFFF' : ON_GOLD,
        fontFamily: 'inherit',
        fontSize: '13.5px',
        fontWeight: 700,
        cursor: busy || disabled ? 'default' : 'pointer',
        opacity: busy ? 0.8 : disabled ? 0.6 : 1,
      }}
    >
      {busy && <Spinner size={14} />}
      {children}
    </button>
  );
}

/** How long something just ordered may take to show up, in milliseconds. */
const PATIENCE = 20000;

/** In place of an order that is not in the list: not yet, or not any more. */
export function MissingOrder({
  C,
  openKey,
  seen,
}: {
  C: EvoCloudPalette;
  openKey: string;
  /** The last order that was shown. */
  seen: string | null;
}) {
  const [isLate, setIsLate] = React.useState(false);
  React.useEffect(() => {
    setIsLate(false);
    const timer = setTimeout(() => setIsLate(true), PATIENCE);
    return () => clearTimeout(timer);
  }, [openKey]);
  if (seen === openKey) {
    return <Note C={C}>This was deleted. You can close this panel.</Note>;
  }
  return isLate ? (
    <Note C={C}>
      It is not on this cluster. It may have been deleted. You can close this panel.
    </Note>
  ) : (
    <Loading C={C}>
      Looking for your order. If you just placed it, it should appear here shortly.
    </Loading>
  );
}

/** The number of a step, in a circle, or a tick once it is done. */
export const StepNumber = ({
  C,
  done = false,
  children,
}: {
  C: EvoCloudPalette;
  done?: boolean;
  children: React.ReactNode;
}) => (
  <span
    aria-hidden
    style={{
      flexShrink: 0,
      width: '22px',
      height: '22px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: done ? C.healthySoft : C.goldSoft,
      border: `1px solid ${done ? C.healthyBorder : C.goldBorder}`,
      borderRadius: '50%',
      color: done ? C.healthy : C.gold,
      fontSize: '12px',
      fontWeight: 700,
    }}
  >
    {children}
  </span>
);

/** A note in a box: gold for what to know first, red for what went wrong. */
export function Note({
  C,
  bad = false,
  children,
}: {
  C: EvoCloudPalette;
  bad?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      role={bad ? 'alert' : 'note'}
      style={{
        padding: '9px 12px',
        border: `1px solid ${bad ? `${C.danger}55` : C.goldBorder}`,
        borderRadius: '8px',
        background: bad ? `${C.danger}1f` : C.goldSoft,
        fontSize: '12.5px',
        lineHeight: 1.5,
        color: C.textMuted,
        overflowWrap: 'anywhere',
      }}
    >
      {children}
    </div>
  );
}

/** Text to copy into a file of one's own. */
export function CodeBox({
  C,
  code,
  label,
  what,
}: {
  C: EvoCloudPalette;
  code: string;
  /** What it belongs to, and what it is: said by the copy button. */
  label: string;
  what: string;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '8px',
        padding: '10px 10px 10px 12px',
        background: C.surfaceDeep,
        border: `1px solid ${C.border}`,
        borderRadius: '8px',
      }}
    >
      <pre
        style={{
          flex: 1,
          minWidth: 0,
          margin: 0,
          overflow: 'auto',
          fontFamily: MONO,
          fontSize: '11.5px',
          lineHeight: 1.5,
          color: C.textValue,
        }}
      >
        {code}
      </pre>
      <CopyButton C={C} value={code} label={label} what={what} />
    </div>
  );
}

/** What the cluster said, in words for somebody who does not run it. */
export function explain(err: any): string {
  switch (err?.status) {
    case 403:
      return 'You are not allowed to do this. Ask an admin of this cluster.';
    case 409:
      return 'Something changed in the meantime. Check the order again, then retry.';
    default:
      return err?.message || String(err);
  }
}
