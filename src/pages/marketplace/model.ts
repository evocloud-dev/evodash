/**
 * Filtering, sorting, grouping and export for the SaaS Marketplace.
 *
 * What an app is, and how one is recognised on the cluster, is in
 * k8s/appCatalog.ts. This is only how the list of them is arranged.
 */
import { CatalogApp, Installed, installedOf } from '../../k8s/appCatalog';
import { Workload } from '../../k8s/workloads';
import { ExportField, GroupField, SortField, SortState } from '../../ui/listModel';

export interface AppView {
  app: CatalogApp;
  /** Where it runs. Null when the cluster's workloads could not be read. */
  installed: Installed[] | null;
}

export function viewsOf(apps: CatalogApp[], workloads: Workload[] | null): AppView[] {
  return apps.map(app => ({ app, installed: workloads && installedOf(app, workloads) }));
}

export const isInstalled = (view: AppView) => !!view.installed?.length;

export interface AppFilter {
  query: string;
  category: string;
  state: string;
}

export function matchesApp(view: AppView, filter: AppFilter): boolean {
  const { app } = view;
  const query = filter.query.trim().toLowerCase();
  // Descriptions too: people look for "invoicing" as often as for a name.
  const haystack = [app.name, app.id, app.description, ...app.categories].join(' ').toLowerCase();
  return (
    query.split(/\s+/).every(word => haystack.includes(word)) &&
    (filter.category === 'all' || app.categories.includes(filter.category)) &&
    (filter.state === 'all' || isInstalled(view) === (filter.state === 'installed'))
  );
}

/** Every category with how many apps are in it; an app can be in two. */
export function categoryOptions(apps: CatalogApp[]): { value: string; label: string }[] {
  const counts = new Map<string, number>();
  for (const category of apps.flatMap(app => app.categories)) {
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return [
    { value: 'all', label: 'All categories' },
    ...[...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, n]) => ({ value: name, label: `${name} (${n})` })),
  ];
}

export const DEFAULT_SORT: SortState = { key: 'name', dir: 'asc' };

export const SORT_FIELDS: SortField<AppView>[] = [
  { key: 'name', label: 'Name', value: v => v.app.name },
  { key: 'category', label: 'Category', value: v => v.app.categories[0] },
  { key: 'state', label: 'Installed first', value: v => (isInstalled(v) ? 0 : 1) },
];

export const GROUP_FIELDS: GroupField<AppView>[] = [
  // The first is the main one, so an app is listed once.
  { key: 'category', label: 'Category', value: v => v.app.categories[0] },
];

const places = (view: AppView) =>
  [...new Set((view.installed ?? []).map(i => i.workload.namespace))].join(', ');

export const EXPORT_FIELDS: ExportField<AppView>[] = [
  { label: 'App', value: v => v.app.name },
  { label: 'Version', value: v => v.app.version },
  { label: 'Categories', value: v => v.app.categories.join(', ') },
  { label: 'Description', value: v => v.app.description },
  { label: 'Installed in', value: v => places(v) || null },
  { label: 'Source', value: v => v.app.source },
];

/** "Installed in web", for the pill and the table. */
export function installedText(view: AppView): string {
  const namespaces = new Set((view.installed ?? []).map(i => i.workload.namespace));
  return namespaces.size === 1 ? `Installed in ${[...namespaces][0]}` : 'Installed';
}

/** What an <img> can show. An SVG shown that way cannot run scripts or fetch anything. */
export function logoUrl(app: CatalogApp): string | undefined {
  return app.logo ? `data:image/svg+xml,${encodeURIComponent(app.logo)}` : undefined;
}

/** Logos drawn in white or near it, which only show on a dark tile. */
const LIGHT_LOGOS = new Set(['netbox', 'traccar', 'papra', 'opencloud']);

/**
 * What to put behind a logo, on either theme.
 *
 * Most are made for a white page, and a good few are plain black: on the dark
 * theme's own tile those cannot be seen.
 */
export const logoTile = (app: CatalogApp) => (LIGHT_LOGOS.has(app.id) ? '#1e2433' : '#ffffff');
