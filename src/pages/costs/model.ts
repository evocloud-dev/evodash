/**
 * Sorting, export and wording for the Costs page.
 *
 * What the figures are and how they are read is in k8s/opencost.ts.
 */
import { Costs, PriceSource, Spender } from '../../k8s/opencost';
import { ExportField, SortField, SortState } from '../../ui/listModel';

export const DEFAULT_SORT: SortState = { key: 'total', dir: 'desc' };

const cost = (key: keyof Costs, label: string): SortField<Spender> => ({
  key,
  label,
  value: s => s.costs[key],
  firstDir: 'desc',
});

export const SORT_FIELDS: SortField<Spender>[] = [
  cost('total', 'Cost'),
  { key: 'name', label: 'Namespace', value: s => s.name },
  cost('cpu', 'CPU'),
  cost('memory', 'Memory'),
  cost('storage', 'Storage'),
  cost('network', 'Network'),
  // Most wasteful first, which is what someone sorting by this is after.
  { key: 'efficiency', label: 'In use', value: s => s.efficiency, firstDir: 'asc' },
];

const cents = (amount: number) => Math.round(amount * 10000) / 10000;

export const EXPORT_FIELDS: ExportField<Spender>[] = [
  { label: 'Namespace', value: s => s.name },
  { label: 'Cost', value: s => cents(s.costs.total) },
  { label: 'CPU', value: s => cents(s.costs.cpu) },
  { label: 'Memory', value: s => cents(s.costs.memory) },
  { label: 'Storage', value: s => cents(s.costs.storage) },
  { label: 'Network', value: s => cents(s.costs.network) },
  { label: 'Other', value: s => cents(s.costs.other) },
  {
    label: 'In use (%)',
    value: s => (s.efficiency === null ? null : Math.round(s.efficiency * 100)),
  },
];

/**
 * What a cost is made of, for the bars.
 *
 * "Other" only from half a cent: under that it is what rounding the rest left over.
 */
export function partsOf(costs: Costs): { label: string; value: number }[] {
  return [
    { label: 'CPU', value: costs.cpu },
    { label: 'Memory', value: costs.memory },
    { label: 'Storage', value: costs.storage },
    { label: 'Network', value: costs.network },
    ...(costs.other >= 0.005 ? [{ label: 'Other', value: costs.other }] : []),
  ];
}

export function efficiencyText(efficiency: number | null): string {
  if (efficiency === null) {
    return '—';
  }
  return efficiency > 0 && efficiency < 0.01 ? '<1%' : `${Math.round(efficiency * 100)}%`;
}

const PROVIDERS: Record<string, string> = {
  gcp: 'Google Cloud',
  aws: 'AWS',
  azure: 'Azure',
  oracle: 'Oracle Cloud',
  digitalocean: 'DigitalOcean',
};

/** Whose prices the figures use, said so nobody takes them for a bill. */
export function pricesText(prices: PriceSource): string {
  switch (prices.kind) {
    case 'built-in':
      return (
        'These are estimates, not a bill. OpenCost has not been given prices for this cluster, so ' +
        'it uses its built-in ones, which are Google Cloud’s for the US. If you run your own ' +
        'servers, compare the namespaces with each other rather than trusting the dollars.'
      );
    case 'own':
      return 'These are estimates, not a bill, using the prices set in OpenCost for this cluster.';
    case 'cloud': {
      const name = PROVIDERS[prices.provider.toLowerCase()] ?? prices.provider;
      return `These are estimates from ${name}’s public prices, not a bill. Your discounts may not be in them.`;
    }
    default:
      return 'These are estimates worked out by OpenCost, not a bill.';
  }
}

/** Round steps for an axis: at most four, reaching at least `max`. */
export function axisSteps(max: number): number[] {
  if (!(max > 0)) {
    return [0];
  }
  const rough = max / 3;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map(n => n * size).find(n => n >= rough) ?? 10 * size;
  const steps = [0];
  while (steps[steps.length - 1] < max * 0.999) {
    steps.push(steps.length * step);
  }
  return steps;
}
