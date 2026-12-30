import { describe, expect, it, vi } from 'vitest';
import { listedApps, SHIPPED } from '../../k8s/appCatalog';
import { Workload } from '../../k8s/workloads';
import {
  AppFilter,
  categoryOptions,
  installedText,
  isInstalled,
  logoUrl,
  matchesApp,
  viewsOf,
} from './model';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn() }));

const APPS = listedApps(SHIPPED.apps);
const ghost: Workload = {
  kind: 'Deployment',
  namespace: 'web',
  name: 'blog',
  labels: {},
  images: ['ghost:6'],
  ownerGroups: [],
  serviceAccount: 'default',
};

const names = (filter: Partial<AppFilter>, workloads: Workload[] | null = [ghost]) =>
  viewsOf(APPS, workloads)
    .filter(v => matchesApp(v, { query: '', category: 'all', state: 'all', ...filter }))
    .map(v => v.app.name);

describe('filtering', () => {
  it('shows everything to begin with', () => {
    expect(names({})).toHaveLength(APPS.length);
  });

  it('searches what an app does, and every word of the search', () => {
    expect(names({ query: 'invoicing' })).toContain('Invoice Ninja');
    expect(names({ query: 'git review' })).toEqual(expect.arrayContaining(['Gitea', 'Forgejo']));
    expect(names({ query: 'git zebra' })).toEqual([]);
  });

  it('finds an app under each of its categories', () => {
    for (const category of ['E-Commerce', 'Calendar/Scheduling']) {
      expect(names({ category })).toContain('Hi.Events');
    }
  });

  it('splits installed from not', () => {
    expect(names({ state: 'installed' })).toEqual(['Ghost']);
    expect(names({ state: 'missing' })).toHaveLength(APPS.length - 1);
  });
});

describe('an app', () => {
  it('says where it is', () => {
    const view = viewsOf(APPS, [ghost]).find(isInstalled)!;
    expect(installedText(view)).toBe('Installed in web');
    const twice = {
      ...view,
      installed: [...view.installed!, { workload: { ...ghost, namespace: 'b' }, version: null }],
    };
    expect(installedText(twice)).toBe('Installed');
  });

  it('is not called missing when the cluster could not be read', () => {
    expect(viewsOf(APPS, null)[0].installed).toBeNull();
  });

  it('has a logo an image can show, or none', () => {
    for (const app of APPS) {
      expect(logoUrl(app) ?? 'data:image/svg+xml,').toMatch(/^data:image\/svg\+xml,/);
    }
  });
});

it('counts an app in every category it is in', () => {
  const total = categoryOptions(APPS)
    .slice(1)
    .reduce((n, o) => n + Number(o.label.match(/\((\d+)\)$/)?.[1]), 0);
  expect(total).toBe(APPS.flatMap(a => a.categories).length);
});
