/** A few words with a model, to see that it works and what it is like. */
import React from 'react';
import { ask, mayAsk, Said } from '../../ai/tryIt';
import { EvoCloudPalette } from '../../palette';
import { Loading } from '../../ui/chrome';
import { Input } from '../infrastructure/inputs';
import { explain, MainButton, Note } from '../selfCheckout/parts';

export function TryIt({
  C,
  name,
  namespace,
}: {
  C: EvoCloudPalette;
  name: string;
  namespace: string;
}) {
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  const [said, setSaid] = React.useState<Said[]>([]);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const isHere = React.useRef(true);

  React.useEffect(() => {
    isHere.current = true;
    mayAsk(namespace).then(yes => isHere.current && setAllowed(yes));
    return () => {
      isHere.current = false;
    };
  }, [namespace]);

  if (allowed === false) {
    return (
      <Note C={C}>You may not talk to apps here from this page. Your own apps still can.</Note>
    );
  }

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = text.trim();
    if (!question || busy) {
      return;
    }
    const next: Said[] = [...said, { role: 'user', content: question }];
    setSaid(next);
    setText('');
    setError(null);
    setBusy(true);
    try {
      const answer = await ask(namespace, name, next);
      if (isHere.current) {
        setSaid([...next, { role: 'assistant', content: answer }]);
      }
    } catch (err) {
      if (isHere.current) {
        // Back in the box, to send it again.
        setSaid(said);
        setText(question);
        setError(explain(err));
      }
    }
    if (isHere.current) {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} style={{ display: 'grid', gap: '10px' }}>
      <div aria-live="polite" style={{ display: 'grid', gap: '8px' }}>
        {said.map(({ role, content }, i) => (
          <div
            key={i}
            style={{
              justifySelf: role === 'user' ? 'end' : 'start',
              maxWidth: '88%',
              padding: '8px 11px',
              fontSize: '13px',
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              color: C.textValue,
              background: role === 'user' ? C.surfaceSunken : C.surfaceDeep,
              border: `1px solid ${C.border}`,
              borderRadius: '10px',
            }}
          >
            {content}
          </div>
        ))}
        {busy && <Loading C={C}>Writing an answer. This can take a minute.</Loading>}
      </div>
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <Input
          C={C}
          aria-label={`Ask ${name} something`}
          placeholder="Ask it something"
          value={text}
          onChange={setText}
        />
        <MainButton C={C} busy={busy} disabled={!text.trim()}>
          Send
        </MainButton>
      </div>
    </form>
  );
}
