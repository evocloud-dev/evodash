/** Questions and pieces more than one of these uses. */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { Field } from '../clouds/types';

/** Everything at a path, or null where the user may not look or it is not there. */
export const listed = (path: string): Promise<any[] | null> =>
  request(path).then(
    list => list?.items ?? [],
    () => null
  );

export const PICK_ONE = { value: '', label: 'Pick one' };

export const picked = (value: string) => (value ? null : 'Pick one.');

/** `namespaces` is null where the user may not look. */
export const namespaceField = (namespaces: string[] | null, hint: string): Field => ({
  key: 'namespace',
  label: 'Namespace',
  hint,
  ...(namespaces
    ? {
        type: 'choice',
        choices: [PICK_ONE, ...namespaces.map(name => ({ value: name, label: name }))],
        problem: picked,
      }
    : { type: 'text' }),
});

const ADDRESS =
  /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** What is wrong with something like shop.company.com. `*.company.com` is fine. */
export function addressProblem(address: string): string | null {
  if (address.includes('/') || address.includes(':')) {
    return 'Use only the name, such as shop.company.com, without https:// or anything behind it.';
  }
  if (/^[\d.]+$/.test(address)) {
    return 'Use a name, not an IP address.';
  }
  return address.length > 253 || !ADDRESS.test(address)
    ? `“${address}” is not a full address. It should look like shop.company.com.`
    : null;
}

export const isUnder = (address: string, zones: string[]) =>
  zones.some(zone => address === zone || address.endsWith(`.${zone}`));

/** Every setting a Deployment starts its programs with. */
export const argumentsOf = (deployment: any): string[] =>
  (deployment?.spec?.template?.spec?.containers ?? []).flatMap((c: any) => [
    ...(c.command ?? []),
    ...(c.args ?? []),
  ]);
