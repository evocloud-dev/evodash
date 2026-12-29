/** Where somebody is in the steps to get a key. Steps are counted from 0. */
import React from 'react';

export interface Guide {
  /** The step to do now. Those before it are done; past the last one, all are. */
  at: number;
  /** The one whose text shows. */
  open: number | null;
  /** The whole guide is folded away. */
  folded: boolean;
}

export type GuideMove =
  | { type: 'fold' }
  | { type: 'toggle'; step: number }
  /** This step is done, on to the next. */
  | { type: 'done'; step: number }
  /** A whole key was filled in, so there is nothing left to look up. */
  | { type: 'filled'; steps: number }
  /** The provider refused the key, and this step is where that is put right. */
  | { type: 'redo'; step: number };

export const START: Guide = { at: 0, open: 0, folded: false };
/** For replacing a key: whoever does that has been here before. */
export const FOLDED: Guide = { ...START, folded: true };

export function guideAfter(guide: Guide, move: GuideMove): Guide {
  switch (move.type) {
    case 'fold':
      return { ...guide, folded: !guide.folded };
    case 'toggle':
      return guide.open === move.step
        ? { ...guide, open: null }
        : // Opening a later step says the ones before it are done.
          { ...guide, open: move.step, at: Math.max(guide.at, move.step) };
    case 'done':
      return { ...guide, at: Math.max(guide.at, move.step + 1), open: move.step + 1 };
    case 'filled':
      return { at: move.steps, open: null, folded: true };
    case 'redo':
      return { at: move.step, open: move.step, folded: false };
  }
}

/** Kept while the page is open: people close the panel on their way to the provider. */
const kept = new Map<string, Guide>();

export function useGuide(key: string, start: Guide) {
  const [guide, setGuide] = React.useState(() => kept.get(key) ?? start);
  const move = React.useCallback(
    (by: GuideMove) =>
      setGuide(before => {
        const after = guideAfter(before, by);
        // What was filled in is not kept, so neither is that it was.
        if (by.type !== 'filled') {
          kept.set(key, after);
        }
        return after;
      }),
    [key]
  );
  const forget = React.useCallback(() => kept.delete(key), [key]);
  return { guide, move, forget };
}
