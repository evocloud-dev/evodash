/** Deleting something ordered: what is lost, then its name typed to be sure. */
import React from 'react';
import { EvoCloudPalette } from '../../palette';
import { Code } from '../../ui/chrome';
import { Input } from '../infrastructure/inputs';
import { explain, MainButton, Note, SideButton } from './parts';

export function ConfirmDelete({
  C,
  title,
  what,
  isHarmless = false,
  onDelete,
  onDeleted,
}: {
  C: EvoCloudPalette;
  title: string;
  /** What deleting it does. */
  what: string;
  /** Nothing exists yet, so nothing is lost and nothing has to be typed. */
  isHarmless?: boolean;
  onDelete: () => Promise<unknown>;
  onDeleted: () => void;
}) {
  const [asking, setAsking] = React.useState(false);
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
      onDeleted();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  if (!asking) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <p style={{ margin: 0, fontSize: '12.5px', lineHeight: 1.55, color: C.textMuted }}>
          {what}
        </p>
        <SideButton C={C} danger onClick={() => setAsking(true)}>
          {isHarmless ? 'Cancel this order' : `Delete ${title}`}
        </SideButton>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '420px' }}>
      <Note C={C} bad={!isHarmless}>
        {what}
      </Note>
      {!isHarmless && (
        <div style={{ display: 'grid', gap: '6px', fontSize: '12.5px' }}>
          <label htmlFor="delete-name">
            Type <Code>{title}</Code> to confirm
          </label>
          <Input C={C} id="delete-name" value={typed} onChange={setTyped} />
        </div>
      )}
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      <div style={{ display: 'flex', gap: '10px' }}>
        <MainButton
          C={C}
          danger
          busy={busy}
          disabled={!isHarmless && typed.trim() !== title}
          onClick={go}
        >
          {busy ? 'Deleting' : isHarmless ? 'Cancel the order' : 'Delete it'}
        </MainButton>
        <SideButton C={C} onClick={() => setAsking(false)}>
          Keep it
        </SideButton>
      </div>
    </div>
  );
}
