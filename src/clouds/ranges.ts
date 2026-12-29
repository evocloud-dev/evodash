/** IPv4 addresses and ranges, as `10.0.0.0/16`. */

const PART = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`^${PART}(\\.${PART}){3}$`);

export const isAddress = (text: string) => IPV4.test(text);

const toNumber = (address: string) =>
  address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

const toAddress = (n: number) =>
  [24, 16, 8, 0].map(shift => Math.floor(n / 2 ** shift) % 256).join('.');

export interface Range {
  first: number;
  last: number;
  bits: number;
}

/** Null unless it is a range written from its first address. */
export function parseRange(text: string): Range | null {
  const [address, bits, ...rest] = text.trim().split('/');
  if (rest.length || !/^\d{1,2}$/.test(bits ?? '') || Number(bits) > 32 || !isAddress(address)) {
    return null;
  }
  const size = 2 ** (32 - Number(bits));
  const first = toNumber(address);
  return first % size === 0 ? { first, last: first + size - 1, bits: Number(bits) } : null;
}

export const overlap = (a: Range, b: Range) => a.first <= b.last && b.first <= a.last;

export const inside = (inner: Range, outer: Range) =>
  inner.first >= outer.first && inner.last <= outer.last;

/** Part `index` of `range`, when it is cut into parts of `/bits`. */
export function part(range: Range, bits: number, index: number): Range | null {
  const size = 2 ** (32 - bits);
  const first = range.first + index * size;
  const last = first + size - 1;
  return bits >= range.bits && index >= 0 && last <= range.last ? { first, last, bits } : null;
}

export const writeRange = (range: Range) => `${toAddress(range.first)}/${range.bits}`;

const PRIVATE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].map(r => parseRange(r)!);

/** What is wrong with a range for a private network, between two sizes. */
export function privateRangeProblem(text: string, largest: number, smallest: number) {
  const range = parseRange(text);
  if (!range) {
    return 'Use a range written from its first address, like 10.0.0.0/16.';
  }
  if (!PRIVATE.some(p => inside(range, p))) {
    return 'Use a range starting with 10., 172.16. to 172.31. or 192.168., which are kept for private networks.';
  }
  if (range.bits < largest || range.bits > smallest) {
    return `The number after the slash has to be from ${largest} to ${smallest}.`;
  }
  return null;
}
