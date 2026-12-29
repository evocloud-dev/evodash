import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchPriceSource,
  fetchReport,
  fetchWorkloads,
  money,
  openCostAt,
  percent,
  priceSource,
  RawAllocation,
  reportOf,
  workloadsOf,
} from './opencost';

const request = vi.hoisted(() => vi.fn());
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request }));

const NOW = Date.parse('2026-12-24T12:00:00Z');
const AT = { namespace: 'opencost', service: 'opencost-operator', port: 9003 };

/** One allocation as OpenCost 1.118 writes it, for a day of December. */
const spent = (day: number, total: number, extra: Partial<RawAllocation> = {}): RawAllocation => {
  const date = (d: number) => `2026-12-${String(d).padStart(2, '0')}T00:00:00Z`;
  return {
    window: { start: date(day), end: date(day + 1) },
    start: date(day),
    end: date(day + 1),
    cpuCost: total,
    ramCost: 0,
    totalCost: total,
    totalEfficiency: 0.5,
    ...extra,
  };
};

describe('a report', () => {
  const report = reportOf(
    [
      null,
      { shop: spent(22, 4), kafka: spent(22, 1), __idle__: spent(22, 5) },
      { shop: spent(23, 6), __idle__: spent(23, 3), __unmounted__: spent(23, 1) },
    ],
    NOW
  );

  it('adds namespaces up over the days, dearest first', () => {
    expect(report.namespaces.map(ns => [ns.name, ns.costs.total])).toEqual([
      ['shop', 10],
      ['kafka', 1],
    ]);
  });

  it('keeps what nobody used apart, and still counts it', () => {
    expect(report).toMatchObject({ total: 20, idle: 8, unusedDisks: 1 });
    expect(report.used.total).toBe(11);
  });

  it('leaves out the days before OpenCost was there', () => {
    expect(report.days.map(d => [d.date.slice(0, 10), d.used, d.unused])).toEqual([
      ['2026-12-22', 5, 5],
      ['2026-12-23', 6, 4],
    ]);
  });

  it('works a month out from the hours really covered, not those asked for', () => {
    expect(report.hours).toBe(48);
    expect(report.monthly).toBeCloseTo((20 / 48) * 730);
  });

  it('does not guess a month from an hour', () => {
    const early = reportOf(
      [{ shop: spent(24, 1, { start: '2026-12-24T10:00:00Z', end: '2026-12-24T11:00:00Z' }) }],
      NOW
    );
    expect(early.monthly).toBeNull();
    expect(early.days[0].partial).toBe(true);
  });

  it('keeps a quiet day in the middle in its place', () => {
    const gap = reportOf([{ shop: spent(20, 1) }, {}, { shop: spent(22, 1) }, null], NOW);
    expect(gap.days.map(d => d.date.slice(8, 10))).toEqual(['20', '21', '22']);
    expect(gap.days[1].used).toBe(0);
  });

  it('is empty, not broken, when there is nothing yet', () => {
    for (const sets of [[], [null], [{}]]) {
      expect(reportOf(sets, NOW)).toMatchObject({ total: 0, monthly: null, days: [] });
    }
  });

  it('weighs efficiency by what was spent', () => {
    const [shop] = reportOf(
      [
        { shop: spent(22, 9, { totalEfficiency: 0.1 }) },
        { shop: spent(23, 1, { totalEfficiency: 0.9 }) },
      ],
      NOW
    ).namespaces;
    expect(shop.efficiency).toBeCloseTo(0.18);
  });

  it('gives no efficiency to what asked for no computing', () => {
    const disk = spent(22, 2, { cpuCost: 0, pvCost: 2, totalEfficiency: 0 });
    expect(reportOf([{ disk }], NOW).namespaces[0].efficiency).toBeNull();
  });

  it('splits a cost by what it was for', () => {
    const [ns] = reportOf(
      [
        {
          shop: spent(22, 10, {
            cpuCost: 3,
            ramCost: 2,
            pvCost: 1,
            networkCost: 0.5,
            loadBalancerCost: 0.5,
          }),
        },
      ],
      NOW
    ).namespaces;
    expect(ns.costs).toEqual({ total: 10, cpu: 3, memory: 2, storage: 1, network: 1, other: 3 });
  });

  it('reads a missing or broken number as nothing', () => {
    const bad = { shop: spent(22, 1, { ramCost: null, totalCost: NaN }) };
    expect(reportOf([bad], NOW).total).toBe(0);
  });
});

describe('workloads', () => {
  it('are named by their controller', () => {
    const found = workloadsOf([
      {
        'deployment/api': spent(22, 2, {
          properties: { controller: 'api', controllerKind: 'deployment' },
        }),
        '__unallocated__/__unallocated__': spent(22, 1, { properties: {} }),
      },
    ]);
    expect(found.map(w => [w.kind, w.name])).toEqual([
      ['deployment', 'api'],
      [null, 'Pods started on their own'],
    ]);
  });
});

describe('whose prices', () => {
  it('tells the built-in ones from ones somebody set', () => {
    const custom = { provider: 'custom' };
    expect(priceSource(custom, { default: { CPU: '0.031611' } }).kind).toBe('built-in');
    expect(priceSource(custom, { default: { CPU: '0.01' } }).kind).toBe('own');
    expect(priceSource(custom, null).kind).toBe('unknown');
    expect(priceSource({ provider: 'GCP' }, null)).toEqual({ kind: 'cloud', provider: 'GCP' });
    expect(priceSource(null, null).kind).toBe('unknown');
  });
});

describe('finding OpenCost', () => {
  it('takes the API port, not the web page', () => {
    // The Service EvoCloud's release makes: chart 2.5, release opencost-operator.
    const service = {
      metadata: { name: 'opencost-operator', namespace: 'opencost' },
      spec: {
        ports: [
          { name: 'http-ui', port: 9090 },
          { name: 'http', port: 9003 },
        ],
      },
    };
    expect(openCostAt({ items: [service] })).toEqual(AT);
    expect(openCostAt({ items: [] })).toBeNull();
    expect(openCostAt(null)).toBeNull();
  });
});

describe('asking', () => {
  // In braces: vitest calls whatever a hook returns once the test is over.
  beforeEach(() => {
    request.mockReset();
  });

  it('goes through the API server, a day at a time and with idle', async () => {
    request.mockResolvedValue({ code: 200, data: [{ shop: spent(22, 4) }] });
    expect((await fetchReport(AT, '7d')).total).toBe(4);
    const url = new URL(request.mock.calls[0][0], 'http://x');
    expect(url.pathname).toBe(
      '/api/v1/namespaces/opencost/services/opencost-operator:9003/proxy/allocation'
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      window: '7d',
      aggregate: 'namespace',
      step: '1d',
      includeIdle: 'true',
    });
  });

  it('asks for one namespace only', async () => {
    request.mockResolvedValue({ code: 200, data: [{}] });
    expect(await fetchWorkloads(AT, '7d', 'shop')).toEqual([]);
    const url = new URL(request.mock.calls[0][0], 'http://x');
    expect(url.searchParams.get('filter')).toBe('namespace:"shop"');
  });

  it('notices a failure wrapped in a success', async () => {
    request.mockResolvedValue({ code: 500, message: 'prometheus is down' });
    await expect(fetchReport(AT, '7d')).rejects.toThrow('prometheus is down');
  });

  it('shrugs when the prices cannot be read', async () => {
    request.mockImplementation(() => Promise.reject(new Error('no')));
    expect(await fetchPriceSource(AT)).toEqual({ kind: 'unknown' });
  });
});

describe('format', () => {
  it('writes money and shares as people do', () => {
    expect([0, 0.004, 12.4, 1204.4].map(money)).toEqual(['$0.00', '<$0.01', '$12.40', '$1,204']);
    expect(percent(1, 4)).toBe('25%');
    expect(percent(1, 1000)).toBe('<1%');
    expect(percent(0, 0)).toBe('0%');
  });
});
