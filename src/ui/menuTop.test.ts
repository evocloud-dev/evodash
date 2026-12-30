import { describe, expect, it } from 'vitest';
import { MenuEntry, toTop } from './menuTop';

type Filter = (entry: MenuEntry) => MenuEntry | null;

/** How Headlamp runs a filter up to 0.43: a level at a time, on the entries themselves. */
function older(items: MenuEntry[], filter: Filter): MenuEntry[] {
  const inside = (item: MenuEntry): MenuEntry => {
    if (item.subList) {
      item.subList = item.subList.filter(it => filter(it)).map(inside);
    }
    return item;
  };
  return items.filter(it => filter(it)).map(inside);
}

/** And after that: an entry and all below it at a time, on copies. */
function newer(items: MenuEntry[], filter: Filter): MenuEntry[] {
  return items.flatMap(item => {
    const filtered = filter(item);
    if (!filtered) {
      return [];
    }
    const copy = { ...item, ...filtered };
    if (copy.subList) {
      copy.subList = newer(copy.subList, filter);
    }
    return [copy];
  });
}

const menu = (): any[] => [
  { name: 'home', icon: 'mdi:home', hide: true },
  { name: 'cluster', subList: [{ name: 'nodes' }, { name: 'namespaces' }] },
  { name: 'map' },
  { name: 'crds', subList: [{ name: 'group', subList: [{ name: 'kind' }] }] },
  {
    name: 'evocloud',
    icon: 'shield',
    subList: [{ name: 'overview' }, { name: 'delivery', subList: [{ name: 'apps' }] }],
  },
  { name: 'kubescape', subList: [{ name: 'scans' }] },
];

describe.each([
  ['older', older],
  ['newer', newer],
])('the top of the menu in %s Headlamp', (_, run) => {
  const [home, cluster, map, crds, evocloud, kubescape] = menu();

  it('is ours, with every other entry whole and in its old order', () => {
    const result = toTop('evocloud').reduce(run, menu());
    expect(result).toEqual([evocloud, home, cluster, map, crds, kubescape]);
  });

  it('is the same each time the menu is built', () => {
    const filters = toTop('evocloud');
    filters.reduce(run, menu());
    expect(filters.reduce(run, menu())).toEqual([evocloud, home, cluster, map, crds, kubescape]);
  });

  it('stays when ours is there already', () => {
    const result = toTop('evocloud').reduce(run, [menu()[4], menu()[0]]);
    expect(result).toEqual([evocloud, home]);
  });

  it('is left alone when ours is hidden', () => {
    const without = () => menu().filter(it => it.name !== 'evocloud');
    expect(toTop('evocloud').reduce(run, without())).toEqual(without());
  });

  it('works beside the filter of another plugin', () => {
    const noMap: Filter = entry => (entry.name === 'map' ? null : entry);
    const order = [evocloud, home, cluster, crds, kubescape];
    expect([noMap, ...toTop('evocloud')].reduce(run, menu())).toEqual(order);
    expect([...toTop('evocloud'), noMap].reduce(run, menu())).toEqual(order);
  });
});
