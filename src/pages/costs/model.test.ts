import { describe, expect, it } from 'vitest';
import { axisSteps, efficiencyText, partsOf, pricesText } from './model';

describe('axis', () => {
  it('takes round steps that reach the highest day', () => {
    expect(axisSteps(5)).toEqual([0, 2, 4, 6]);
    expect(axisSteps(30)).toEqual([0, 10, 20, 30]);
    expect(axisSteps(0)).toEqual([0]);
    for (const max of [0.003, 0.7, 1, 13.37, 99, 101, 4821]) {
      const steps = axisSteps(max);
      expect(steps[steps.length - 1]).toBeGreaterThanOrEqual(max * 0.999);
      expect(steps.length).toBeLessThanOrEqual(5);
    }
  });
});

describe('wording', () => {
  it('always says the figures are estimates', () => {
    for (const prices of [
      { kind: 'built-in' },
      { kind: 'own' },
      { kind: 'unknown' },
      { kind: 'cloud', provider: 'GCP' },
    ] as const) {
      expect(pricesText(prices)).toMatch(/estimates.*not a bill/);
    }
    expect(pricesText({ kind: 'cloud', provider: 'GCP' })).toContain('Google Cloud');
  });

  it('tells nothing used from nothing asked for', () => {
    expect([null, 0, 0.004, 0.425, 1.3].map(efficiencyText)).toEqual([
      '—',
      '0%',
      '<1%',
      '43%',
      '130%',
    ]);
  });

  it('mentions other costs only when there are some', () => {
    const costs = { total: 1, cpu: 1, memory: 0, storage: 0, network: 0, other: 0 };
    expect(partsOf(costs)).toHaveLength(4);
    expect(partsOf({ ...costs, other: 0.0001 })).toHaveLength(4);
    expect(partsOf({ ...costs, other: 1 })).toHaveLength(5);
  });
});
