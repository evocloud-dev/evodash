/**
 * The form to order something, or to change it, on any Self-Checkout page.
 *
 * Beside the questions is what the order comes to so far: what is still missing,
 * what to know first, and the order itself for those who want to read it.
 */
import yaml from 'js-yaml';
import React from 'react';
import { factsOf, problemsIn, visibleFields } from '../../clouds/form';
import { Context, Field, Form } from '../../clouds/types';
import { EvoCloudPalette } from '../../palette';
import { KeyValues, MONO } from '../../ui/chrome';
import { FieldInput, Picking } from '../infrastructure/FieldInput';
import { Input, Labelled, smallText } from '../infrastructure/inputs';
import { explain, MainButton, Note, SideButton, Unfold } from './parts';

export function OrderSheet({
  C,
  asks,
  longest,
  form,
  context,
  allowed,
  notes,
  footer,
  aside,
  rest = 'cannot be changed once it is made. For something different, order a new one and delete this one.',
  objects,
  onChange,
  onSubmit,
  picking,
}: {
  C: EvoCloudPalette;
  asks: {
    fields: Field[];
    what?: string;
    nameHint?: string;
    nameProblem?: (name: string) => string | null;
  };
  /** How long a name may be. */
  longest: number;
  /** Kept by the page, so closing the panel does not lose what was filled in. */
  form: Form;
  /** `before` is set when changing something. */
  context: Context;
  /** Null until it is known. */
  allowed: boolean | null;
  /** What to know before sending it. */
  notes: string[];
  /** Under the button: what happens then. */
  footer: string;
  aside?: React.ReactNode;
  /** After "The rest": why those are not asked when changing it. */
  rest?: string;
  /** What is written to the cluster. */
  objects: () => object[];
  /** Takes the change alone: an answer that arrives late must not undo others. */
  onChange: (patch: Form) => void;
  onSubmit: () => Promise<void>;
  /** For questions answered with something else on the same cloud. */
  picking?: Picking;
}) {
  const [left, setLeft] = React.useState<Record<string, boolean>>({});
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const root = React.useRef<HTMLFormElement>(null);

  const { before } = context;
  const problems = problemsIn(asks, longest, form, context);
  const shown = (key: string) => (tried || left[key] ? problems[key] ?? null : null);
  const leave = (key: string) => () => setLeft(l => ({ ...l, [key]: true }));

  const fields = visibleFields(asks, form);
  const asked = before ? fields.filter(f => f.editable) : fields;
  const labels: Record<string, string> = {
    name: 'Name',
    ...Object.fromEntries(fields.map(f => [f.key, f.label])),
  };
  const missing = Object.keys(problems);
  const isUnchanged = !!before && JSON.stringify(before) === JSON.stringify(form);

  const goTo = (key: string) => {
    leave(key)();
    const control = root.current?.querySelector<HTMLElement>(`[id="field-${key}"]`);
    control?.scrollIntoView({ block: 'center' });
    control?.focus({ preventScroll: true });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (missing.length) {
      goTo(missing[0]);
      return;
    }
    setBusy(true);
    try {
      await onSubmit();
    } catch (err: any) {
      setError(
        err?.status === 409 && !before
          ? `There is something called “${form.name}” already.`
          : explain(err)
      );
      setBusy(false);
    }
  };

  const note = (
    <Labelled
      C={C}
      id="field-purpose"
      label="Note"
      optional
      hint="What you need it for. Helps whoever looks at it later."
    >
      <Input
        C={C}
        id="field-purpose"
        value={form.purpose ?? ''}
        onChange={purpose => onChange({ purpose })}
      />
    </Labelled>
  );

  return (
    <form
      ref={root}
      onSubmit={submit}
      noValidate
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))',
        alignItems: 'start',
        gap: '24px',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 }}>
        {!before && (
          <>
            {asks.what && (
              <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.5, color: C.textMuted }}>
                {asks.what}
              </p>
            )}
            <Labelled
              C={C}
              id="field-name"
              label="Name"
              hint={`${
                asks.nameHint ? `${asks.nameHint} ` : ''
              }Small letters, numbers and dashes, up to ${longest}.`}
              problem={shown('name')}
            >
              <Input
                C={C}
                id="field-name"
                value={form.name}
                bad={!!shown('name')}
                onChange={name => onChange({ name })}
                onBlur={() => form.name && leave('name')()}
              />
            </Labelled>
          </>
        )}
        {asked.map(field => (
          <FieldInput
            key={field.key}
            C={C}
            field={field}
            form={form}
            picking={picking}
            problem={shown(field.key)}
            onChange={value => onChange({ [field.key]: value })}
            onLeave={leave(field.key)}
          />
        ))}
        {note}
        {before && asked.length < fields.length + 1 && (
          <p style={{ margin: 0, ...smallText(C) }}>
            {asked.length ? 'The rest' : 'Everything else'} {rest}
          </p>
        )}
      </div>

      <aside
        style={{
          position: 'sticky',
          top: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          minWidth: 0,
          padding: '16px',
          background: C.surfaceSunken,
          border: `1px solid ${C.border}`,
          borderRadius: '10px',
        }}
      >
        <h3 style={{ margin: 0, fontSize: '13px', fontWeight: 600 }}>
          {before ? 'After the change' : 'Your order'}
        </h3>
        <KeyValues
          C={C}
          rows={[{ k: 'Name', v: form.name || 'Not yet' }, ...factsOf(asks, form)]}
        />

        {missing.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <span style={{ fontSize: '12.5px', fontWeight: 600 }}>Still needed</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {missing.map(key => (
                <SideButton key={key} C={C} onClick={() => goTo(key)}>
                  {labels[key]}
                </SideButton>
              ))}
            </div>
          </div>
        )}

        <ul
          style={{
            margin: 0,
            paddingLeft: '17px',
            fontSize: '12.5px',
            lineHeight: 1.5,
            color: C.textMuted,
          }}
        >
          {notes.map(line => (
            <li key={line} style={{ marginBottom: '4px' }}>
              {line}
            </li>
          ))}
        </ul>
        {aside}

        {missing.length === 0 && !before && (
          <details style={{ fontSize: '12.5px', color: C.textMuted }}>
            <Unfold C={C}>See it as YAML</Unfold>
            <pre
              style={{
                margin: '8px 0 0',
                padding: '10px',
                maxHeight: '260px',
                overflow: 'auto',
                background: C.surfaceDeep,
                borderRadius: '8px',
                fontFamily: MONO,
                fontSize: '11px',
                lineHeight: 1.45,
                color: C.textValue,
              }}
            >
              {objects()
                .map(object => yaml.dump(object))
                .join('---\n')}
            </pre>
          </details>
        )}

        {error && (
          <Note C={C} bad>
            {error}
          </Note>
        )}
        {allowed === false ? (
          <Note C={C}>You may not {before ? 'change' : 'place'} orders here. Ask an admin.</Note>
        ) : (
          <>
            <MainButton C={C} busy={busy} disabled={isUnchanged}>
              {busy ? 'Sending' : before ? 'Save the change' : 'Place order'}
            </MainButton>
            <span style={smallText(C)}>{isUnchanged ? 'Nothing is different yet.' : footer}</span>
          </>
        )}
      </aside>
    </form>
  );
}
