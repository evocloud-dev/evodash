import { describe, expect, it } from 'vitest';
import { FOLDED, Guide, guideAfter, GuideMove, START } from './keyGuide';

const after = (...moves: GuideMove[]) => moves.reduce<Guide>(guideAfter, START);

describe('the steps to get a key', () => {
  it('starts at the first, open', () => {
    expect(START).toEqual({ at: 0, open: 0, folded: false });
  });

  it('moves on when one is done', () => {
    expect(after({ type: 'done', step: 0 })).toEqual({ at: 1, open: 1, folded: false });
  });

  it('counts the steps before an opened one as done', () => {
    expect(after({ type: 'toggle', step: 2 })).toEqual({ at: 2, open: 2, folded: false });
  });

  it('keeps the place while looking back', () => {
    const guide = after({ type: 'toggle', step: 2 }, { type: 'toggle', step: 0 });
    expect(guide).toEqual({ at: 2, open: 0, folded: false });
    expect(guideAfter(guide, { type: 'toggle', step: 0 }).open).toBeNull();
  });

  it('folds away once a key is filled in, all done', () => {
    expect(after({ type: 'filled', steps: 3 })).toEqual({ at: 3, open: null, folded: true });
  });

  it('comes back at the step that puts a refused key right', () => {
    expect(after({ type: 'filled', steps: 4 }, { type: 'redo', step: 1 })).toEqual({
      at: 1,
      open: 1,
      folded: false,
    });
  });

  it('is folded, not finished, for replacing a key', () => {
    expect(guideAfter(FOLDED, { type: 'fold' })).toEqual(START);
  });
});
