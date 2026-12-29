/** Small pieces the form and the order panel share. */
import React from 'react';
import { EvoCloudPalette } from '../../palette';
import { CopyButton, MONO, Spinner } from '../../ui/chrome';
import { ON_GOLD } from '../../ui/listView';

export function MainButton({
  C,
  busy = false,
  disabled = false,
  onClick,
  children,
}: {
  C: EvoCloudPalette;
  /** Working on it: spins, and cannot be pressed again. */
  busy?: boolean;
  disabled?: boolean;
  /** Left out in a form, where the button submits. */
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type={onClick ? 'button' : 'submit'}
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
        background: C.goldFill,
        border: 0,
        borderRadius: '8px',
        color: ON_GOLD,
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
