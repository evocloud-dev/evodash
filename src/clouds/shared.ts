/** Questions and checks more than one provider uses. */
import { inside, isAddress, overlap, parseRange, part, Range, writeRange } from './ranges';
import { Choice, Form, NumberField, Rule, RulesField } from './types';

export const EVERYONE = '0.0.0.0/0';

export const filled = (value: unknown) =>
  String(value ?? '').trim() ? null : 'This field is required.';

export const wholeNumber = (value: string) =>
  /^[1-9]\d{0,14}$/.test(value.trim()) ? null : 'This is a number, like 11833724.';

export const anyRange = (value: string) =>
  parseRange(value) ? null : 'Use a range written from its first address, like 10.0.0.0/16.';

/* ----------------------------------------------------------------- subnets */

export const SUBNET_SIZES: Choice[] = [
  { value: '20', label: 'About 4,000 addresses', detail: 'Large' },
  { value: '22', label: 'About 1,000 addresses', detail: 'Medium' },
  { value: '24', label: 'About 250 addresses', detail: 'Standard' },
  { value: '26', label: 'About 60 addresses', detail: 'Small' },
];

/** The ranges a subnet form asks for: `count` in a row, one per zone. */
export function subnetRanges(form: Form, count: number): Range[] | null {
  const network = parseRange(form.network?.range ?? '');
  if (!network) {
    return null;
  }
  const ranges = Array.from({ length: count }, (_, i) =>
    part(network, Number(form.size), Number(form.number) + i)
  );
  return ranges.every(Boolean) ? (ranges as Range[]) : null;
}

/**
 * Which part of the network a subnet gets.
 *
 * The modules count parts from zero, so the form does too, and says which
 * addresses that comes to.
 */
export function subnetNumber(count: number): NumberField {
  return {
    type: 'number',
    key: 'number',
    label: count > 1 ? 'Which parts of the network' : 'Which part of the network',
    start: 0,
    min: 0,
    max: 4095,
    hint: form => {
      const ranges = subnetRanges(form, count);
      return ranges
        ? `Counted from 0. This gives ${ranges.map(writeRange).join(', ')}.`
        : 'Counted from 0. Pick the network to see which addresses it gives.';
    },
    problem: (_value, form, { others }) => {
      const network = parseRange(form.network?.range ?? '');
      if (!network) {
        return null;
      }
      const ranges = subnetRanges(form, count);
      if (!ranges) {
        return Number(form.size) < network.bits
          ? 'The network is smaller than this size. Pick a smaller size.'
          : 'The network has no such part. Use a lower number or a smaller size.';
      }
      const taken = others.find(
        other =>
          other.network?.id === form.network?.id &&
          (subnetRanges(other, count) ?? []).some(o => ranges.some(r => overlap(o, r)))
      );
      return taken ? `The subnet "${taken.name}" uses these addresses. Try another number.` : null;
    },
  };
}

/** For an address that has to be in a network, once the network is known. */
export function addressInside(value: string, range: string | undefined) {
  if (!isAddress(value.trim())) {
    return 'Use an address like 10.0.0.5.';
  }
  const network = parseRange(range ?? '');
  const address = parseRange(`${value.trim()}/32`);
  return network && address && !inside(address, network)
    ? `This is not in the network, which is ${range}.`
    : null;
}

/* --------------------------------------------------------------- firewalls */

const isPort = (text: string) => /^\d{1,5}$/.test(text) && +text >= 1 && +text <= 65535;

/** "443" or "8000-8100". */
export function portsOf(text: string): [number, number] | null {
  const [from, to = from, ...rest] = text.trim().split('-');
  return !rest.length && isPort(from) && isPort(to) && +from <= +to ? [+from, +to] : null;
}

/** Ports nobody should open to everyone without meaning to. */
const RISKY: Record<string, string> = {
  22: 'sign in to your servers',
  3389: 'sign in to your servers',
  3306: 'reach your database',
  5432: 'reach your database',
  6379: 'reach your data',
  27017: 'reach your database',
};

export function riskyRules(rules: Rule[] = []): string[] {
  return rules
    .filter(rule => rule.from === EVERYONE)
    .flatMap(rule => {
      const ports = portsOf(rule.port);
      const hit = ports && Object.keys(RISKY).find(p => +p >= ports[0] && +p <= ports[1]);
      return hit ? [`Port ${hit} is open to everyone, so anyone can try to ${RISKY[hit]}.`] : [];
    });
}

export const rulesField: RulesField = {
  type: 'rules',
  key: 'rules',
  label: 'Who may reach your servers',
  hint: 'Everything not listed here is blocked.',
  editable: true,
  problem: (rules: Rule[] = []) => {
    if (rules.length === 0) {
      return 'Add at least one, or nobody can reach your servers.';
    }
    if (rules.some(r => !portsOf(r.port))) {
      return 'A port is a number from 1 to 65535, or a range like 8000-8100.';
    }
    return rules.some(r => !parseRange(r.from))
      ? 'Use a range like 203.0.113.7/32 for one address, or 0.0.0.0/0 for everyone.'
      : null;
  },
};
