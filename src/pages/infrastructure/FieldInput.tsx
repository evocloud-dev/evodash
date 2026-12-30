/** One question of an order form, whatever its type. */
import React from 'react';
import { EVERYONE } from '../../clouds/shared';
import { Field, Form, Provider, RefField, Rule } from '../../clouds/types';
import { Order, takeFrom } from '../../k8s/orders';
import { EvoCloudPalette } from '../../palette';
import { ICON_BUTTON, isForbidden, Loading } from '../../ui/chrome';
import { Note, SideButton } from '../selfCheckout/parts';
import { FamilyCards, Input, Labelled, Select, smallText } from './inputs';
import { LookupInput } from './LookupInput';

/** What a question answered with something else on the same cloud needs. */
export interface Picking {
  provider: Provider;
  /** Everything ordered on the same account, to pick from. */
  orders: Order[];
  /** Open the form of another kind of thing, for a list with nothing in it. */
  onOrderOther: (resource: string) => void;
}

interface Props {
  C: EvoCloudPalette;
  field: Field;
  form: Form;
  problem: string | null;
  onChange: (value: unknown) => void;
  onLeave: () => void;
  picking?: Picking;
}

/** About how many letters fit in a dropdown. */
const LINE = 60;

export function FieldInput(props: Props) {
  const { C, field, form, problem, onChange, onLeave } = props;
  const id = `field-${field.key}`;
  const value = form[field.key];
  const hint = typeof field.hint === 'function' ? field.hint(form) : field.hint;
  const label = { C, id, label: field.label, optional: field.optional, hint, problem };

  switch (field.type) {
    case 'switch':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
          <label style={{ display: 'flex', gap: '9px', fontSize: '12.5px', fontWeight: 600 }}>
            <input
              id={id}
              type="checkbox"
              checked={!!value}
              onChange={e => onChange(e.target.checked)}
              style={{ margin: '1px 0 0', accentColor: C.goldFill }}
            />
            {field.label}
          </label>
          {value && field.warning ? (
            <Note C={C}>{field.warning}</Note>
          ) : (
            hint && <span style={smallText(C)}>{hint}</span>
          )}
        </div>
      );
    case 'choice': {
      if (field.families) {
        return (
          <Labelled {...label} group>
            <FamilyCards
              C={C}
              id={id}
              value={value}
              families={field.families}
              onChange={onChange}
            />
          </Labelled>
        );
      }
      // Explanations too long for a line of the dropdown go under it, for the one picked.
      const fits = field.choices.every(c => c.label.length + (c.detail?.length ?? 0) <= LINE);
      const detail = !fits && field.choices.find(c => c.value === value)?.detail;
      return (
        <Labelled {...label} hint={[detail, hint].filter(Boolean).join(' ')}>
          <Select
            C={C}
            id={id}
            value={value}
            bad={!!problem}
            choices={fits ? field.choices : field.choices.map(c => ({ ...c, detail: undefined }))}
            onChange={onChange}
          />
        </Labelled>
      );
    }
    case 'ref':
      return (
        <Labelled {...label}>
          {props.picking && <RefInput {...props} {...props.picking} field={field} id={id} />}
        </Labelled>
      );
    case 'lookup':
      return (
        <Labelled {...label} group>
          <LookupInput
            C={C}
            id={id}
            field={field}
            value={value ?? null}
            bad={!!problem}
            onChange={onChange}
          />
        </Labelled>
      );
    case 'rules':
      return (
        <Labelled {...label} group>
          <RulesInput C={C} id={id} rules={value ?? []} onChange={onChange} onLeave={onLeave} />
        </Labelled>
      );
    case 'number':
      return (
        <Labelled {...label}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
            <Input
              C={C}
              id={id}
              type="number"
              min={field.min}
              max={field.max}
              value={String(value)}
              bad={!!problem}
              onChange={onChange}
              onBlur={onLeave}
              style={{ width: '130px' }}
            />
            {field.unit && (
              <span style={{ fontSize: '13px', color: C.textMuted }}>{field.unit}</span>
            )}
          </span>
        </Labelled>
      );
    default:
      return (
        <Labelled {...label}>
          <Input
            C={C}
            id={id}
            type={field.secret ? 'password' : 'text'}
            // "off" is ignored for passwords; this keeps saved ones from being filled in.
            autoComplete={field.secret ? 'new-password' : 'off'}
            value={value ?? ''}
            bad={!!problem}
            placeholder={field.placeholder}
            onChange={onChange}
            onBlur={onLeave}
          />
        </Labelled>
      );
  }
}

const BY_HAND = '(by hand)';

/** Pick something ordered here, or say where it is when it was made elsewhere. */
function RefInput({
  C,
  id,
  provider,
  field,
  form,
  orders,
  problem,
  onChange,
  onLeave,
  onOrderOther,
}: Props & Picking & { id: string; field: RefField }) {
  const value = form[field.key];
  const resource = provider.resources.find(r => r.id === field.resource)!;
  const choices = orders.filter(o => o.resource.id === field.resource && o.state !== 'removing');
  const [reading, setReading] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // The last one picked wins, should an earlier one answer later.
  const latest = React.useRef<string>('');

  const pick = async (name: string) => {
    latest.current = name;
    setError(null);
    if (name === BY_HAND) {
      setReading(null);
      onChange({ from: null, ...Object.fromEntries(field.take.map(t => [t.key, ''])) });
      return;
    }
    const order = choices.find(o => o.name === name)!;
    setReading(name);
    let taken: Form | null = null;
    let why = `“${order.title}” has not said its details yet. Try again in a moment.`;
    try {
      taken = await takeFrom(field, order);
    } catch (err) {
      why = isForbidden(err)
        ? `You may not read the details of “${order.title}”.${
            field.byHand === false ? ' Ask an admin.' : ' Type them in instead.'
          }`
        : `The details of “${order.title}” could not be read.`;
    }
    if (latest.current !== name) {
      return;
    }
    setReading(null);
    setError(taken ? null : why);
    onChange(taken);
  };

  const byHand = !!value && value.from === null;
  return (
    <>
      <Select
        C={C}
        id={id}
        value={reading ?? (byHand ? BY_HAND : value?.from ?? '')}
        bad={!!problem}
        onBlur={onLeave}
        onChange={pick}
        choices={[
          {
            value: '',
            label: choices.length ? 'Select one' : 'Order a new one',
            disabled: true,
          },
          ...choices.map(o => ({
            value: o.name,
            label: o.state === 'ready' ? o.title : `${o.title} (${o.label.toLowerCase()})`,
            disabled: o.state !== 'ready',
          })),
          ...(field.byHand === false ? [] : [{ value: BY_HAND, label: 'Use an existing' }]),
        ]}
      />
      {reading && (
        <Loading C={C}>
          Reading its details from “{orders.find(o => o.name === reading)?.title}”
        </Loading>
      )}
      {choices.length === 0 && !byHand && (
        <SideButton C={C} onClick={() => onOrderOther(field.resource)}>
          Order a new: {resource.name} →
        </SideButton>
      )}
      {error && (
        <span role="alert" style={{ ...smallText(C), color: C.danger }}>
          {error}
        </span>
      )}
      {byHand && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: '8px',
          }}
        >
          {field.take.map(taken => (
            <label key={taken.key} style={{ display: 'grid', gap: '4px', ...smallText(C) }}>
              {taken.label}
              <Input
                C={C}
                value={value[taken.key] ?? ''}
                bad={!!problem && !!taken.problem?.(value[taken.key] ?? '')}
                placeholder={taken.placeholder}
                onChange={text => onChange({ ...value, [taken.key]: text })}
                onBlur={onLeave}
              />
            </label>
          ))}
        </div>
      )}
    </>
  );
}

const USUAL: { label: string; rules: Rule[] }[] = [
  {
    label: 'Website',
    rules: ['80', '443'].map(port => ({ port, protocol: 'tcp', from: EVERYONE })),
  },
  { label: 'Sign-in (SSH)', rules: [{ port: '22', protocol: 'tcp', from: '' }] },
  { label: 'Something else', rules: [{ port: '', protocol: 'tcp', from: EVERYONE }] },
];

function RulesInput({
  C,
  id,
  rules,
  onChange,
  onLeave,
}: {
  C: EvoCloudPalette;
  id: string;
  rules: Rule[];
  onChange: (rules: Rule[]) => void;
  onLeave: () => void;
}) {
  const change = (at: number, patch: Partial<Rule>) =>
    onChange(rules.map((rule, i) => (i === at ? { ...rule, ...patch } : rule)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {rules.map((rule, i) => (
        <div
          key={i}
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(56px, 1fr) 74px minmax(88px, 1.4fr) 28px',
            alignItems: 'center',
            gap: '7px',
          }}
        >
          <Input
            C={C}
            id={i === 0 ? id : undefined}
            aria-label={`Port of rule ${i + 1}`}
            value={rule.port}
            placeholder="Port"
            onChange={port => change(i, { port })}
            onBlur={onLeave}
          />
          <Select
            C={C}
            label={`Protocol of rule ${i + 1}`}
            value={rule.protocol}
            choices={[
              { value: 'tcp', label: 'TCP' },
              { value: 'udp', label: 'UDP' },
            ]}
            onChange={protocol => change(i, { protocol: protocol as Rule['protocol'] })}
          />
          <Select
            C={C}
            label={`Who rule ${i + 1} lets in`}
            value={rule.from === EVERYONE ? 'all' : 'some'}
            choices={[
              { value: 'all', label: 'Everyone' },
              { value: 'some', label: 'Only from' },
            ]}
            onChange={who => change(i, { from: who === 'all' ? EVERYONE : '' })}
          />
          <button
            type="button"
            className="evo-iconbtn"
            aria-label={`Remove rule ${i + 1}`}
            title="Remove"
            onClick={() => onChange(rules.filter((_, at) => at !== i))}
            style={{ ...ICON_BUTTON, color: C.textDim, fontSize: '16px' }}
          >
            ×
          </button>
          {rule.from !== EVERYONE && (
            <Input
              C={C}
              aria-label={`Addresses rule ${i + 1} lets in`}
              value={rule.from}
              placeholder="Your address, like 203.0.113.7/32"
              onChange={from => change(i, { from })}
              onBlur={onLeave}
              style={{ gridColumn: '1 / 4' }}
            />
          )}
        </div>
      ))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {USUAL.map(({ label, rules: added }) => (
          <SideButton key={label} C={C} onClick={() => onChange([...rules, ...added])}>
            + {label}
          </SideButton>
        ))}
      </div>
    </div>
  );
}
