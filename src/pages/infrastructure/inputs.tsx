/** The controls the forms of this page are made of. */
import React from 'react';
import { Choice } from '../../clouds/types';
import { EvoCloudPalette } from '../../palette';

export const controlStyle = (C: EvoCloudPalette, bad = false): React.CSSProperties => ({
  width: '100%',
  minHeight: '36px',
  boxSizing: 'border-box',
  padding: '0 11px',
  background: C.control,
  border: `1px solid ${bad ? C.danger : C.border}`,
  borderRadius: '8px',
  color: C.text,
  fontFamily: 'inherit',
  fontSize: '13px',
});

export const smallText = (C: EvoCloudPalette): React.CSSProperties => ({
  fontSize: '11.5px',
  lineHeight: 1.45,
  color: C.textDim,
});

/** A label, its control, and under it what is wrong or else a hint. */
export function Labelled({
  C,
  id,
  label,
  optional,
  hint,
  problem,
  group,
  children,
}: {
  C: EvoCloudPalette;
  id: string;
  label: string;
  optional?: boolean;
  hint?: string | null;
  problem?: string | null;
  /** Several controls under one label. */
  group?: boolean;
  children: React.ReactNode;
}) {
  const words = (
    <>
      {label}
      {optional && <span style={{ fontWeight: 400, color: C.textDim }}> (optional)</span>}
    </>
  );
  const heading: React.CSSProperties = { fontSize: '12.5px', fontWeight: 600 };
  return (
    <div
      role={group ? 'group' : undefined}
      aria-labelledby={group ? `${id}-label` : undefined}
      style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}
    >
      {group ? (
        <span id={`${id}-label`} style={heading}>
          {words}
        </span>
      ) : (
        <label htmlFor={id} style={heading}>
          {words}
        </label>
      )}
      {children}
      {(problem || hint) && (
        <span
          id={`${id}-note`}
          style={problem ? { ...smallText(C), color: C.danger } : smallText(C)}
        >
          {problem ?? hint}
        </span>
      )}
    </div>
  );
}

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  C: EvoCloudPalette;
  bad?: boolean;
  value: string;
  onChange: (value: string) => void;
};

export const Input = ({ C, bad, onChange, style, ...rest }: InputProps) => (
  <input
    autoComplete="off"
    spellCheck={false}
    {...rest}
    onChange={e => onChange(e.target.value)}
    aria-invalid={!!bad}
    aria-describedby={rest.id && `${rest.id}-note`}
    style={{ ...controlStyle(C, bad), ...style }}
  />
);

export function Select({
  C,
  id,
  value,
  choices,
  onChange,
  bad,
  disabled,
  label,
  onBlur,
}: {
  C: EvoCloudPalette;
  id?: string;
  value: string;
  choices: (Choice & { disabled?: boolean })[];
  onChange: (value: string) => void;
  bad?: boolean;
  disabled?: boolean;
  /** For one without a label of its own beside it. */
  label?: string;
  onBlur?: () => void;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onBlur={onBlur}
      onChange={e => onChange(e.target.value)}
      aria-label={label}
      aria-invalid={!!bad}
      aria-describedby={id && `${id}-note`}
      style={{
        ...controlStyle(C, bad),
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.7 : 1,
      }}
    >
      {choices.map(c => (
        <option
          key={c.value}
          value={c.value}
          disabled={c.disabled}
          style={{ background: C.control, color: C.text }}
        >
          {c.label}
          {c.detail && `: ${c.detail}`}
        </option>
      ))}
    </select>
  );
}

/** A few choices side by side, each with a word of explanation. */
export function ChoiceCards({
  C,
  id,
  value,
  choices,
  onChange,
}: {
  C: EvoCloudPalette;
  id: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        gap: '8px',
      }}
    >
      {choices.map(c => {
        const on = c.value === value;
        return (
          <label
            key={c.value}
            style={{
              display: 'flex',
              gap: '9px',
              padding: '10px 12px',
              background: on ? C.goldSoft : C.control,
              border: `1px solid ${on ? C.goldBorder : C.border}`,
              borderRadius: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              type="radio"
              id={on ? id : undefined}
              name={id}
              checked={on}
              onChange={() => onChange(c.value)}
              style={{ margin: '2px 0 0', accentColor: C.goldFill }}
            />
            <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span style={{ fontSize: '13px', fontWeight: 600 }}>{c.label}</span>
              {c.detail && <span style={smallText(C)}>{c.detail}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** A button that reads as a link, for the lesser thing to do. */
export function TextButton({
  C,
  onClick,
  danger,
  children,
}: {
  C: EvoCloudPalette;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: 0,
        background: 'transparent',
        border: 0,
        color: danger ? C.danger : C.link,
        fontFamily: 'inherit',
        fontSize: '12.5px',
        fontWeight: 600,
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  );
}
