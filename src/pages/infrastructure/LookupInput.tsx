/** Pick one thing out of a long list from outside, by searching it. */
import React from 'react';
import { matching } from '../../clouds/form';
import { LookupField, LookupItem } from '../../clouds/types';
import { EvoCloudPalette } from '../../palette';
import { Loading } from '../../ui/chrome';
import { Note, SideButton, Unfold } from '../selfCheckout/parts';
import { Input, smallText } from './inputs';

export function LookupInput({
  C,
  id,
  field,
  value,
  bad,
  onChange,
}: {
  C: EvoCloudPalette;
  id: string;
  field: LookupField;
  value: LookupItem | null;
  bad: boolean;
  onChange: (value: LookupItem | null) => void;
}) {
  const [items, setItems] = React.useState<LookupItem[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [asked, setAsked] = React.useState(0);
  const [search, setSearch] = React.useState('');

  React.useEffect(() => {
    let cancelled = false;
    setFailed(false);
    field.load().then(
      found => !cancelled && setItems(found),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [asked]);

  if (value) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '9px',
          padding: '12px',
          background: C.goldSoft,
          border: `1px solid ${C.goldBorder}`,
          borderRadius: '8px',
        }}
      >
        <Words C={C} item={value} />
        {value.link && (
          <a
            href={value.link}
            target="_blank"
            rel="noreferrer noopener"
            style={{ fontSize: '12.5px', color: C.link }}
          >
            Read about it ↗
          </a>
        )}
        {!!value.can?.length && (
          <details style={{ fontSize: '12.5px', color: C.textMuted }}>
            <Unfold C={C}>What it can do ({value.can.length})</Unfold>
            <p style={{ margin: '9px 0 0', lineHeight: 1.6, overflowWrap: 'anywhere' }}>
              {value.can.join(', ')}
            </p>
          </details>
        )}
        <SideButton C={C} onClick={() => onChange(null)}>
          Pick another
        </SideButton>
      </div>
    );
  }
  if (failed) {
    return (
      <>
        <Note C={C} bad>
          {field.failed}
        </Note>
        <div>
          <SideButton C={C} onClick={() => setAsked(n => n + 1)}>
            Try again
          </SideButton>
        </div>
      </>
    );
  }
  if (!items) {
    return <Loading C={C}>Reading the list</Loading>;
  }
  const found = matching(items, search);
  return (
    <>
      <Input
        C={C}
        id={id}
        type="search"
        value={search}
        bad={bad}
        placeholder={field.placeholder}
        onChange={setSearch}
        // Enter would send the whole form.
        onKeyDown={e => e.key === 'Enter' && e.preventDefault()}
      />
      <span role="status" style={smallText(C)}>
        {found.length === items.length ? `${items.length} to pick from` : `${found.length} found`}
      </span>
      {found.length > 0 && (
        <ul
          style={{
            margin: 0,
            padding: 0,
            maxHeight: '340px',
            overflowY: 'auto',
            listStyle: 'none',
            border: `1px solid ${C.border}`,
            borderRadius: '8px',
          }}
        >
          {found.map((item, i) => (
            <li key={item.id} style={{ borderTop: i ? `1px solid ${C.border}` : undefined }}>
              <button
                type="button"
                className="evo-button"
                onClick={() => onChange(item)}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '10px 12px',
                  background: C.control,
                  border: 'none',
                  color: C.text,
                  fontFamily: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <Words C={C} item={item} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const Words = ({ C, item }: { C: EvoCloudPalette; item: LookupItem }) => (
  <span style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
    <span style={{ fontSize: '13px', fontWeight: 600 }}>{item.label}</span>
    <span style={{ fontSize: '12.5px', lineHeight: 1.45, color: C.textMuted }}>{item.detail}</span>
    <span style={{ ...smallText(C), overflowWrap: 'anywhere' }}>{item.from}</span>
  </span>
);
