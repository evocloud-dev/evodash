/**
 * Turning CustomResourceDefinitions into what the schema browser renders.
 *
 * Same split as appEndpoints/model.ts: the shape of the data and the rules for
 * filtering it, with no React and no colour in it. The tree walk itself lives in
 * k8s/crdSchema.ts, because it is a fact about OpenAPI rather than about this
 * page.
 *
 * A version is still the unit of contract: a CRD that serves v1beta1 and v1 is
 * two different schemas, and {@link SchemaView} is one of them. The detail page
 * reads one version at a time and switches between them.
 *
 * The list, though, shows one entry per *kind* ({@link KindView}), with its
 * versions as chips. One card per version doubled up much of the page for no
 * gain: the versions of a kind belong together, and opening a kind lands on its
 * newest served version with the others one click away.
 */
// A type only: the module itself talks to Headlamp, which tests cannot load.
import type { BuiltinResource } from '../../k8s/builtinSchemas';
import { countFields, CrdSpec, OpenAPIV3Schema, SchemaField } from '../../k8s/crdSchema';
import { EvoCloudPalette } from '../../palette';
import { fuzzyMatch, fuzzyMatchAny } from '../../ui/chrome';
import { ExportField, GroupField, SortField, SortState } from '../../ui/listModel';
import {
  builtinProjectOf,
  commonVersion,
  CrdTags,
  projectOf,
  projectVersionOf,
  sourceOf,
} from './projects';

/**
 * A row in an expanded card.
 *
 * `kind` says what the value means rather than what colour it is, so the palette
 * stays out of here — the same split appEndpoints/model.ts uses.
 */
export interface MetaRow {
  k: string;
  v: string;
  kind: 'plain' | 'served' | 'storage';
}

export interface SchemaView {
  /** Stable across re-renders and unique per version. */
  key: string;
  /** `metadata.name` of the CRD — `plural.group`, and the detail route's id. */
  crdName: string;
  group: string;
  version: string;
  kind: string;
  plural: string;
  namespaced: boolean;
  /** Served versions are reachable through the API; unserved ones are not. */
  served: boolean;
  /** The version objects are persisted as. Exactly one per CRD. */
  storage: boolean;
  shortNames: string[];
  categories: string[];
  fieldCount: number;
  created?: string;
  /** Shown when the card is opened; see {@link metaTone}. */
  meta: MetaRow[];
  /** The version's own schema, for the detail page's tree and raw view. */
  schema?: OpenAPIV3Schema;
  /** The tool or operator the CRD belongs to — see crdSchemas/projects.ts. */
  project: string;
  /** That project's release as the CRD records it, if it does. */
  projectVersion: string | null;
  /** How the CRD was installed, in a few words, if anything says. */
  source: string | null;
  /**
   * Served by the API server without a CRD: Kubernetes itself or an aggregated
   * API. Its schema is not loaded with the list — see k8s/builtinSchemas.ts —
   * so {@link fieldCount} is 0 and `schema` is absent until the kind is opened.
   */
  builtin: boolean;
  /** What defines the kind — see {@link KindType}. */
  type: KindType;
  /** The CRD's labels and annotations, for the Source panel. Empty for built-ins. */
  tags: CrdTags;
}

/**
 * What defines a kind, which the table shows in its Type column:
 *
 * - `crd`: a CustomResourceDefinition someone installed.
 * - `builtin`: part of Kubernetes itself — Pod, Deployment.
 * - `addon`: served by an extension API server registered with the cluster
 *   (an aggregated API), like Kubescape's storage. No CRD, not Kubernetes.
 */
export type KindType = 'crd' | 'builtin' | 'addon';

export const KIND_TYPE_LABEL: Record<KindType, string> = {
  crd: 'CRD',
  builtin: 'Built-in',
  addon: 'Add-on API',
};

/** One line on what each type means, for tooltips. */
export const KIND_TYPE_NOTE: Record<KindType, string> = {
  crd: 'Defined by a CustomResourceDefinition installed on the cluster',
  builtin: 'Part of Kubernetes itself',
  addon: 'Served by an extension API server (an aggregated API), not by a CRD',
};

const typeLabelOf = (s: { type: KindType }) => KIND_TYPE_LABEL[s.type];

/** Minimal shape of a Headlamp KubeObject, so this file needs no k8s imports. */
interface CrdItem {
  jsonData?: { spec?: CrdSpec };
  metadata: {
    uid?: string;
    name: string;
    creationTimestamp?: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
  };
}

export function buildSchemaViews(items: CrdItem[] | null): SchemaView[] {
  return (items ?? []).flatMap(item => {
    const spec = item.jsonData?.spec;
    if (!spec?.names) {
      return [];
    }
    const names = spec.names;
    const id = item.metadata.uid || item.metadata.name;
    const tags: CrdTags = { ...item.metadata.labels, ...item.metadata.annotations };
    const project = projectOf(spec.group, tags);
    const projectVersion = projectVersionOf(tags);
    const source = sourceOf(tags);

    return (spec.versions ?? []).map(version => {
      const served = version.served ?? false;
      const storage = version.storage ?? false;
      const shortNames = names.shortNames ?? [];
      const categories = names.categories ?? [];
      const fieldCount = countFields(version.schema?.openAPIV3Schema);

      return {
        key: `${id}/${version.name}`,
        crdName: item.metadata.name,
        group: spec.group,
        version: version.name,
        kind: names.kind,
        plural: names.plural,
        namespaced: spec.scope !== 'Cluster',
        served,
        storage,
        shortNames,
        categories,
        fieldCount,
        created: item.metadata.creationTimestamp,
        // What the card face has no room for. `kubectl` first because it is the
        // one people came looking for — the plural is what you actually type,
        // and it is not always the kind lowercased.
        meta: [
          { k: 'kubectl', v: names.plural, kind: 'plain' },
          { k: 'shortNames', v: shortNames.join(', ') || '—', kind: 'plain' },
          { k: 'categories', v: categories.join(', ') || '—', kind: 'plain' },
          { k: 'fields', v: String(fieldCount), kind: 'plain' },
          { k: 'served', v: String(served), kind: 'served' },
          { k: 'storage', v: String(storage), kind: 'storage' },
        ] as MetaRow[],
        schema: version.schema?.openAPIV3Schema,
        project,
        projectVersion,
        source,
        builtin: false,
        type: 'crd' as KindType,
        tags,
      };
    });
  });
}

/**
 * The detail route's id for a built-in kind: `plural.group`, the same shape a
 * CRD's name has, and bare `plural` for the core group. Cannot collide with a
 * CRD, whose group always has a dot, unlike `apps` or the empty core group —
 * and a `*.k8s.io` CRD's group is left out of the built-ins altogether.
 */
export function builtinName(plural: string, group: string): string {
  return group ? `${plural}.${group}` : plural;
}

/**
 * Discovery's kinds, as the same views CRDs produce.
 *
 * `crdGroups` are left out: discovery lists every group the API server serves,
 * the CRDs' included, and those are already in the list with their schemas.
 */
export function buildBuiltinViews(
  resources: BuiltinResource[],
  kubernetesVersion: string | null,
  crdGroups: Set<string>
): SchemaView[] {
  return resources
    .filter(r => !crdGroups.has(r.group))
    .map(r => {
      const project = builtinProjectOf(r.group);
      const kubernetes = project === 'Kubernetes';
      const name = builtinName(r.plural, r.group);
      return {
        key: `builtin:${name}/${r.version}`,
        crdName: name,
        group: r.group,
        version: r.version,
        kind: r.kind,
        plural: r.plural,
        namespaced: r.namespaced,
        served: true,
        storage: false,
        shortNames: r.shortNames,
        categories: r.categories,
        fieldCount: 0,
        meta: [
          { k: 'kubectl', v: r.plural, kind: 'plain' },
          { k: 'shortNames', v: r.shortNames.join(', ') || '—', kind: 'plain' },
          { k: 'categories', v: r.categories.join(', ') || '—', kind: 'plain' },
        ] as MetaRow[],
        project,
        projectVersion: kubernetes ? kubernetesVersion : null,
        source: kubernetes
          ? `Built into Kubernetes${kubernetesVersion ? ` ${kubernetesVersion}` : ''}`
          : 'Served by an aggregated API server',
        builtin: true,
        type: (kubernetes ? 'builtin' : 'addon') as KindType,
        tags: {},
      };
    });
}

/** The core group has no name; it is shown as `core`, which is what the Kubernetes docs call it. */
export function groupLabel(group: string): string {
  return group || 'core';
}

/** A kind's apiVersion: `v1` for the core group, not `/v1`. */
export function apiVersionOf(s: { group: string; version: string }): string {
  return s.group ? `${s.group}/${s.version}` : s.version;
}

/**
 * One kind, as the list shows it: the version it opens on, with every version
 * it has alongside.
 *
 * The fields of {@link SchemaView} are the opening version's, so everything
 * that sorts, groups or draws a version works on a kind unchanged.
 */
export interface KindView extends SchemaView {
  /** Every version of the kind, newest first; the opening one is among them. */
  versions: SchemaView[];
}

/**
 * The version a kind opens on: the newest one the API server serves, the same
 * preference the API server itself uses. A kind that serves none falls back to
 * its newest.
 */
export function primaryVersion(versions: SchemaView[]): SchemaView {
  return versions.find(v => v.served) ?? versions[0];
}

/** Fold the versions of each CRD into one entry. */
export function buildKindViews(schemas: SchemaView[]): KindView[] {
  const byCrd = new Map<string, SchemaView[]>();
  for (const s of schemas) {
    const list = byCrd.get(s.crdName);
    if (list) {
      list.push(s);
    } else {
      byCrd.set(s.crdName, [s]);
    }
  }
  return Array.from(byCrd.values()).map(list => {
    const versions = [...list].sort(compareVersions);
    const primary = primaryVersion(versions);
    const versionNotes = versions.map(
      v => `${v.version}${v.storage ? ' (storage)' : ''}${v.served ? '' : ' (not served)'}`
    );
    return {
      ...primary,
      key: primary.crdName,
      versions,
      meta: [
        { k: 'versions', v: versionNotes.join(', '), kind: 'plain' },
        ...primary.meta.filter(row => row.kind === 'plain'),
        { k: 'installed by', v: primary.source ?? '—', kind: 'plain' },
      ] as MetaRow[],
    };
  });
}

export interface ProjectSummary {
  name: string;
  /** The release most of its CRDs report — see {@link commonVersion}. */
  version: string | null;
  /** The newest API version of its kinds. Every kind has one, so this is never missing. */
  apiVersion: string;
  kinds: number;
  /** Its API groups and its CRDs' labels: what finding its running program goes by. */
  groups: string[];
  tags: CrdTags[];
}

/** Each project present, alphabetically, with its version and how many kinds it has. */
export function projectsOf(kinds: KindView[]): Map<string, ProjectSummary> {
  const grouped = new Map<string, KindView[]>();
  for (const k of kinds) {
    grouped.set(k.project, [...(grouped.get(k.project) ?? []), k]);
  }
  const out = new Map<string, ProjectSummary>();
  Array.from(grouped.keys())
    .sort((a, b) => a.localeCompare(b))
    .forEach(name => {
      const list = grouped.get(name) ?? [];
      out.set(name, {
        name,
        version: commonVersion(list.map(k => k.projectVersion)),
        apiVersion: [...list].sort(compareVersions)[0].version,
        kinds: list.length,
        groups: Array.from(new Set(list.map(k => k.group))),
        tags: list.map(k => k.tags),
      });
    });
  return out;
}

/** Every version of one CRD, newest-looking first — see {@link compareVersions}. */
export function versionsOf(schemas: SchemaView[], crdName: string): SchemaView[] {
  return schemas.filter(s => s.crdName === crdName).sort((a, b) => compareVersions(a, b));
}

/**
 * Kubernetes version precedence: GA above beta above alpha, then by number.
 *
 * `v10` has to sort above `v2`, which a plain string compare gets backwards, and
 * `v1` has to sort above `v1beta1` even though it is the shorter string. This is
 * the order the API server itself prefers versions in, so a CRD's newest stable
 * contract is the one the page opens on.
 */
export function compareVersions(a: { version: string }, b: { version: string }): number {
  const [as, amaj, amin] = versionParts(a.version);
  const [bs, bmaj, bmin] = versionParts(b.version);
  return bs - as || bmaj - amaj || bmin - amin || a.version.localeCompare(b.version);
}

/** Stage (alpha 0, beta 1, GA 2), major, minor; [-1, 0, 0] for a name that is no Kubernetes version. */
function versionParts(v: string): [number, number, number] {
  const m = /^v(\d+)(?:(alpha|beta)(\d+))?$/.exec(v);
  if (!m) {
    return [-1, 0, 0];
  }
  const stage = m[2] === 'alpha' ? 0 : m[2] === 'beta' ? 1 : 2;
  return [stage, Number(m[1]), Number(m[3] ?? 0)];
}

/**
 * {@link compareVersions} as one number, higher meaning newer, for sorting a
 * list by version: v1 above v1beta2 above v1beta1 above v1alpha1, and v10 above
 * v2. A name that is not a Kubernetes version ranks below all of them.
 */
export function versionRank(version: string): number {
  const [stage, major, minor] = versionParts(version);
  return stage < 0 ? -1 : stage * 1e8 + Math.min(major, 9999) * 1e4 + Math.min(minor, 9999);
}

/** Distinct API groups actually present, alphabetically. */
export function groupsOf(schemas: SchemaView[]): string[] {
  return Array.from(new Set(schemas.map(s => groupLabel(s.group)))).sort((a, b) =>
    a.localeCompare(b)
  );
}

export type ScopeFilter = 'all' | 'namespaced' | 'cluster';

export interface Filters {
  /** Free text, matched loosely — see {@link fuzzyMatchAny}. */
  query: string;
  project: string;
  /** `all`, or one {@link KindType}. */
  type: string;
  group: string;
  scope: ScopeFilter;
}

export function matchesFilters(s: KindView, f: Filters): boolean {
  return (
    // Each field on its own rather than one joined string, so a query cannot
    // match by straddling two of them — the same reasoning as the catalog's.
    fuzzyMatchAny(f.query, [
      s.kind,
      s.group,
      s.plural,
      s.project,
      ...s.versions.map(v => v.version),
      ...s.shortNames,
    ]) &&
    (f.project === 'all' || s.project === f.project) &&
    (f.type === 'all' || s.type === f.type) &&
    (f.group === 'all' || groupLabel(s.group) === f.group) &&
    (f.scope === 'all' || (f.scope === 'namespaced') === s.namespaced)
  );
}

/**
 * Kind first, then the version ladder, so the two contracts of one kind sit
 * together with the current one on top. The list hands this order to the sort
 * as its tie-break, so sorting by anything else still keeps a kind's versions
 * in this order.
 */
export function orderSchemas<T extends SchemaView>(schemas: T[]): T[] {
  return [...schemas].sort((a, b) => a.kind.localeCompare(b.kind) || compareVersions(a, b));
}

/* ------------------------------------------------- sort, group and export */

const scopeOf = (s: SchemaView) => (s.namespaced ? 'Namespaced' : 'Cluster');

export const SORT_FIELDS: SortField<KindView>[] = [
  { key: 'kind', label: 'Kind', value: s => s.kind },
  { key: 'project', label: 'Project', value: s => s.project },
  { key: 'type', label: 'Type', value: typeLabelOf },
  { key: 'group', label: 'API group', value: s => groupLabel(s.group) },
  { key: 'version', label: 'Version', value: s => versionRank(s.version), firstDir: 'desc' },
  { key: 'scope', label: 'Scope', value: scopeOf },
  { key: 'fields', label: 'Fields', value: s => s.fieldCount, firstDir: 'desc' },
  {
    key: 'age',
    label: 'Installed',
    value: s => (s.created ? Date.parse(s.created) : null),
    firstDir: 'desc',
  },
];

export const DEFAULT_SORT: SortState = { key: 'kind', dir: 'asc' };

export const GROUP_FIELDS: GroupField<KindView>[] = [
  { key: 'project', label: 'Project', value: s => s.project },
  {
    key: 'type',
    label: 'Type',
    value: typeLabelOf,
    order: [KIND_TYPE_LABEL.crd, KIND_TYPE_LABEL.builtin, KIND_TYPE_LABEL.addon],
  },
  { key: 'group', label: 'API group', value: s => groupLabel(s.group) },
  { key: 'scope', label: 'Scope', value: scopeOf, order: ['Namespaced', 'Cluster'] },
  { key: 'category', label: 'Category', value: s => s.categories[0] ?? 'Uncategorised' },
];

export const EXPORT_FIELDS: ExportField<KindView>[] = [
  { label: 'kind', value: s => s.kind },
  { label: 'project', value: s => s.project },
  { label: 'type', value: typeLabelOf },
  { label: 'group', value: s => groupLabel(s.group) },
  { label: 'version', value: s => s.version },
  { label: 'all versions', value: s => s.versions.map(v => v.version).join(' ') },
  { label: 'plural', value: s => s.plural },
  { label: 'scope', value: scopeOf },
  { label: 'served', value: s => s.served },
  { label: 'storage', value: s => s.storage },
  { label: 'short names', value: s => s.shortNames.join(' ') },
  { label: 'categories', value: s => s.categories.join(' ') },
  { label: 'fields', value: s => s.fieldCount },
  { label: 'created', value: s => s.created ?? null },
  { label: 'crd', value: s => s.crdName },
  { label: 'installed by', value: s => s.source ?? null },
];

/* ------------------------------------------------------------ field search */

/**
 * Whether a field itself matches the query.
 *
 * A leading dot means path-only: `.spec.cluster` finds the field at that path
 * and not everything that mentions it in prose, which is what you want once you
 * know roughly where you are going.
 *
 * Names and paths are matched loosely, descriptions as a plain substring.
 * Subsequence matching over two lines of prose is not a filter — almost any
 * short query is a subsequence of that much text — so allowing it would quietly
 * turn every search into "show everything".
 */
export function fieldMatches(field: SchemaField, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  if (q.startsWith('.')) {
    return fuzzyMatch(q, field.path);
  }
  return (
    fuzzyMatch(q, field.name) ||
    fuzzyMatch(q, field.path) ||
    !!field.description?.toLowerCase().includes(q)
  );
}

/**
 * The tree with only the branches that lead to a match.
 *
 * A field is kept when it matches or when a descendant does, so a hit deep in
 * `.spec` arrives with its parents around it rather than as a bare path. A
 * matching field keeps its whole subtree: having searched out `.spec.storage`,
 * what is inside it is the next thing you want.
 */
export function pruneFields(fields: SchemaField[], query: string): SchemaField[] {
  if (!query.trim()) {
    return fields;
  }
  return fields.flatMap(field => {
    if (fieldMatches(field, query)) {
      return [field];
    }
    const children = pruneFields(field.children, query);
    return children.length > 0 ? [{ ...field, children }] : [];
  });
}

/** How many fields survive a prune, at every depth. */
export function countTree(fields: SchemaField[]): number {
  return fields.reduce((total, f) => total + 1 + countTree(f.children), 0);
}

/* --------------------------------------------------------------- rendering */

/**
 * Colour for a meta row, given what the row means.
 *
 * Only the two rows that change what you can do with the version are toned.
 * `served: false` is the one that can waste someone's afternoon — the schema
 * reads normally and the API server will not accept it — so it is the one
 * marked. A version that is merely not the storage version is unremarkable;
 * every CRD with more than one version has some, and saying so in green is
 * enough without implying the others are wrong.
 */
export function metaTone(C: EvoCloudPalette, row: MetaRow, s: SchemaView): string | undefined {
  if (row.kind === 'served') {
    return s.served ? C.healthy : C.gold;
  }
  if (row.kind === 'storage') {
    return s.storage ? C.healthy : undefined;
  }
  return undefined;
}

/** Sentence under an expanded card's properties. */
export function scopeNote(s: SchemaView): string {
  if (!s.served) {
    return 'Not served by the API server — kept only for objects already stored.';
  }
  return s.namespaced
    ? 'Namespaced: every object belongs to one namespace.'
    : 'Cluster-scoped: manifests carry no namespace.';
}
