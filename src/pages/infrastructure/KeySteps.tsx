/** How to get a key: one step open at a time, folding away as they are done. */
import React from 'react';
import { Provider, Step } from '../../clouds/types';
import { EvoCloudPalette } from '../../palette';
import { CheckIcon, ChevronIcon, Code, CopyButton, GhostButton } from '../../ui/chrome';
import { StepNumber } from '../selfCheckout/parts';
import { Guide, GuideMove } from './keyGuide';

const plainButton: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
  width: '100%',
  padding: 0,
  background: 'transparent',
  border: 0,
  color: 'inherit',
  fontFamily: 'inherit',
  fontSize: '13px',
  fontWeight: 600,
  lineHeight: 1.5,
  textAlign: 'left',
  cursor: 'pointer',
};

export function KeySteps({
  C,
  provider,
  guide,
  move,
}: {
  C: EvoCloudPalette;
  provider: Provider;
  guide: Guide;
  move: (by: GuideMove) => void;
}) {
  const { called, steps } = provider.key;
  const id = React.useId();
  const list = React.useRef<HTMLOListElement>(null);
  // The button just pressed is gone, so the step it opened takes the focus.
  const goTo = React.useRef(false);
  React.useEffect(() => {
    if (goTo.current && guide.open !== null) {
      goTo.current = false;
      list.current?.querySelector<HTMLElement>(`[data-step="${guide.open}"]`)?.focus();
    }
  }, [guide.open]);

  const isAllDone = guide.at >= steps.length;
  return (
    <section
      style={{
        border: `1px solid ${C.border}`,
        borderRadius: '10px',
        background: C.surface,
      }}
    >
      <h3 style={{ margin: 0 }}>
        <button
          type="button"
          aria-expanded={!guide.folded}
          aria-controls={id}
          onClick={() => move({ type: 'fold' })}
          style={{ ...plainButton, padding: '12px 14px' }}
        >
          <span style={{ flex: 1 }}>How to get your {called}</span>
          <span style={{ fontSize: '12px', fontWeight: 400, color: C.textMuted }}>
            {isAllDone
              ? 'Done'
              : guide.at
              ? `Step ${guide.at + 1} of ${steps.length}`
              : `${steps.length} steps`}
          </span>
          <ChevronIcon open={!guide.folded} />
        </button>
      </h3>
      <ol
        ref={list}
        id={id}
        hidden={guide.folded}
        style={{
          margin: 0,
          padding: '2px 14px 14px',
          listStyle: 'none',
          display: guide.folded ? 'none' : 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          gap: '12px',
        }}
      >
        {steps.map((step, i) => {
          const isOpen = guide.open === i;
          const isDone = i < guide.at;
          return (
            <li key={step.title}>
              <button
                type="button"
                data-step={i}
                aria-expanded={isOpen}
                aria-label={`Step ${i + 1}: ${step.title}${isDone ? ', done' : ''}`}
                onClick={() => move({ type: 'toggle', step: i })}
                style={{
                  ...plainButton,
                  color: isOpen || i === guide.at ? C.text : C.textMuted,
                }}
              >
                <StepNumber C={C} done={isDone}>
                  {isDone ? <CheckIcon /> : i + 1}
                </StepNumber>
                <span style={{ flex: 1 }}>{step.title}</span>
                <ChevronIcon open={isOpen} />
              </button>
              {isOpen && (
                <StepText C={C} step={step}>
                  {i < steps.length - 1 && (
                    <div style={{ marginTop: '8px' }}>
                      <GhostButton
                        C={C}
                        onClick={() => {
                          goTo.current = true;
                          move({ type: 'done', step: i });
                        }}
                      >
                        Done, next step
                      </GhostButton>
                    </div>
                  )}
                </StepText>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function StepText({
  C,
  step: { link, lines, copy },
  children,
}: {
  C: EvoCloudPalette;
  step: Step;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        padding: '2px 0 4px 34px',
        fontSize: '13px',
        lineHeight: 1.6,
        color: C.textMuted,
      }}
    >
      {link && (
        <a
          href={link.url}
          target="_blank"
          rel="noreferrer noopener"
          style={{ fontWeight: 600, color: C.link }}
        >
          {link.label} ↗
        </a>
      )}
      <ul style={{ margin: '2px 0 0', paddingLeft: '17px' }}>
        {lines.map(line => (
          <li key={line}>
            <Line C={C} text={line} />
            {line.endsWith(':') &&
              copy?.map(text => (
                <div key={text} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Code>{text}</Code>
                  </span>
                  <CopyButton C={C} value={text} label={text} what="name" />
                </div>
              ))}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

/** `**Next**` stands out, to be found on the other screen. */
const Line = ({ C, text }: { C: EvoCloudPalette; text: string }) => (
  <>
    {text.split('**').map((part, i) =>
      i % 2 ? (
        <strong key={i} style={{ fontWeight: 600, color: C.text }}>
          {part}
        </strong>
      ) : (
        part
      )
    )}
  </>
);
