/**
 * Which project (the tool or operator) a CustomResourceDefinition belongs to.
 *
 * People think in tools: "what did Kyverno install?", not "what is under
 * policies.kyverno.io and wgpolicyk8s.io?". So the catalog groups by project
 * first, the way schemas.fluxoperator.dev does.
 *
 * Nothing on a CRD says "this is Kyverno" outright. What there is, in the order
 * it is trusted:
 *
 * 1. The labels whoever installed it left behind: `app.kubernetes.io/part-of`,
 *    the Helm release, `app.kubernetes.io/instance`, a KubeVela addon's name.
 * 2. The API group itself.
 *
 * Each of those is first checked against {@link KNOWN_PROJECTS}, so a label
 * like `kyverno-operator-crds` and a group like `wgpolicyk8s.io` both come out
 * as "Kyverno". Only when nothing is recognised does the raw label win, and
 * failing that the group's domain, so an operator nobody listed still lands in
 * a group of its own instead of a catch-all.
 */

/** The labels and annotations of a CRD, merged; annotations hold the Helm release. */
export type CrdTags = Record<string, string | undefined>;

/**
 * Display names for projects whose CRDs are common enough to be worth naming.
 * Matched against label values and API groups alike, so each pattern has to be
 * specific enough not to catch a word inside an unrelated name.
 */
const KNOWN_PROJECTS: [RegExp, string][] = [
  [/kyverno|(^|\.)wgpolicyk8s\.io$/, 'Kyverno'],
  [/kubescape/, 'Kubescape'],
  [/kubevela|(^|\.)oam\.dev$/, 'KubeVela'],
  [/(^|\.)gateway\.networking\.k8s\.io$/, 'Gateway API'],
  [/evocloud/, 'EvoCloud'],
  [/cert-manager/, 'cert-manager'],
  [/(^|\.)fluxcd\.io$|flux-operator|controlplane\.io$/, 'Flux'],
  [/argoproj|argo-cd|argocd/, 'Argo'],
  [/(^|\.)monitoring\.coreos\.com$|prometheus-operator|kube-prometheus/, 'Prometheus Operator'],
  [/(^|\.)istio\.io$|^istio/, 'Istio'],
  [/cilium/, 'Cilium'],
  [/(^|\.)keda\.sh$|^keda/, 'KEDA'],
  [/external-secrets/, 'External Secrets'],
  [/crossplane/, 'Crossplane'],
  [/velero/, 'Velero'],
  [/(^|\.)tekton\.dev$|^tekton/, 'Tekton'],
  [/knative/, 'Knative'],
  [/traefik/, 'Traefik'],
  [/metallb/, 'MetalLB'],
  [/longhorn/, 'Longhorn'],
  [/(^|\.)(group)?snapshot\.storage\.k8s\.io$/, 'Volume Snapshots'],
  [/(^|\.)cluster\.x-k8s\.io$/, 'Cluster API'],
];

/** The display name a label value, group or image path names, if any. */
export function known(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const v = value.toLowerCase();
  return KNOWN_PROJECTS.find(([pattern]) => pattern.test(v))?.[1];
}

/** Whether a project is one {@link KNOWN_PROJECTS} names, rather than a raw label or group. */
export function isKnownProject(project: string): boolean {
  return KNOWN_PROJECTS.some(([, name]) => name === project);
}

/**
 * The part of an API group that names who owns it: `hostdata.kubescape.cloud`
 * → `kubescape.cloud`. Groups under the shared Kubernetes domains stay whole,
 * since `snapshot.storage.k8s.io` and `gateway.networking.k8s.io` have nothing
 * in common but the suffix.
 */
export function groupDomain(group: string): string {
  const parts = group.split('.');
  const domain = parts.slice(-2).join('.');
  return domain === 'k8s.io' || domain === 'x-k8s.io' || parts.length <= 2 ? group : domain;
}

/**
 * Whether a group is part of Kubernetes itself: the core group, the unqualified
 * ones (`apps`, `batch`, `policy`, `autoscaling`) and the `*.k8s.io` family.
 * Only asked of groups no CRD covers, so Gateway API, which is a CRD despite
 * its `k8s.io` name, never reaches it.
 */
export function isKubernetesGroup(group: string): boolean {
  return !group.includes('.') || group.endsWith('.k8s.io');
}

/**
 * The project of a kind the API server serves without a CRD. A recognised
 * name first, so an aggregated API like Kubescape's storage lands beside the
 * Kubescape CRDs, then Kubernetes itself, then the group's domain.
 */
export function builtinProjectOf(group: string): string {
  return known(group) || (isKubernetesGroup(group) ? 'Kubernetes' : groupDomain(group));
}

export function projectOf(group: string, tags: CrdTags): string {
  const partOf = tags['app.kubernetes.io/part-of'];
  const release = tags['meta.helm.sh/release-name'];
  const instance = tags['app.kubernetes.io/instance'];
  const addon = tags['addons.oam.dev/name'];
  return (
    known(partOf) ||
    known(release) ||
    known(instance) ||
    known(addon) ||
    known(group) ||
    partOf ||
    release ||
    groupDomain(group)
  );
}

/**
 * The project's own release, when the CRD records one: the app version, else
 * the Helm chart's, else the Gateway API bundle. A KubeVela addon's version is
 * left out on purpose: it is the addon's release, not KubeVela's, and is shown
 * as the source instead.
 */
export function projectVersionOf(tags: CrdTags): string | null {
  const app = tags['app.kubernetes.io/version'];
  if (app) {
    return app;
  }
  const chart = /-(v?\d[\w.+-]*)$/.exec(tags['helm.sh/chart'] ?? '');
  if (chart) {
    return chart[1];
  }
  return tags['gateway.networking.k8s.io/bundle-version'] ?? null;
}

/** How the CRD got onto the cluster, in a few words, or null when nothing says. */
export function sourceOf(tags: CrdTags): string | null {
  const addon = tags['addons.oam.dev/name'];
  if (addon) {
    const v = tags['addons.oam.dev/version'];
    return `KubeVela addon ${addon}${v ? ` ${v}` : ''}`;
  }
  const release = tags['meta.helm.sh/release-name'];
  if (release) {
    const ns = tags['meta.helm.sh/release-namespace'];
    const chart = tags['helm.sh/chart'];
    return `Helm release ${ns ? `${ns}/` : ''}${release}${chart ? ` (chart ${chart})` : ''}`;
  }
  const bundle = tags['gateway.networking.k8s.io/bundle-version'];
  if (bundle) {
    return `Gateway API bundle ${bundle}`;
  }
  return null;
}

/**
 * The version to show beside a project's heading: whichever its CRDs report
 * most often. Kyverno's CRDs, for one, do not all carry the chart labels, and a
 * single stray label should not decide the badge.
 */
export function commonVersion(versions: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const v of versions) {
    if (v) {
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  counts.forEach((count, v) => {
    if (count > bestCount) {
      best = v;
      bestCount = count;
    }
  });
  return best;
}

/** What the CRDs of one project say between them. */
export interface RecordedProject {
  /** As its heading shows it — see {@link commonVersion}. */
  version: string | null;
  groups: string[];
  tags: CrdTags[];
}

/**
 * Every project's CRDs, from their names and labels alone: what a page about a
 * single CRD needs to say the same of its project as the catalog's heading.
 */
export function recordedProjects(
  crds: { name: string; tags: CrdTags }[]
): Map<string, RecordedProject> {
  const out = new Map<string, RecordedProject>();
  for (const { name, tags } of crds) {
    // A CRD is always named `plural.group`.
    const group = name.slice(name.indexOf('.') + 1);
    const project = projectOf(group, tags);
    const entry = out.get(project) ?? { version: null, groups: [], tags: [] };
    entry.tags.push(tags);
    if (!entry.groups.includes(group)) {
      entry.groups.push(group);
    }
    out.set(project, entry);
  }
  out.forEach(entry => (entry.version = commonVersion(entry.tags.map(projectVersionOf))));
  return out;
}

/** One line of a CRD's provenance, for the detail page's Source panel. */
export interface SourceRow {
  k: string;
  v: string;
  /** Set when the value is a link worth following, like an API approval. */
  href?: string;
}

/**
 * Everything the CRD records about where it came from, one row per fact,
 * leaving out what it does not say. The closest the cluster gets to the
 * repository-and-commit line schemas.fluxoperator.dev shows per version.
 */
export function sourceDetails(tags: CrdTags): SourceRow[] {
  const rows: SourceRow[] = [];
  const add = (k: string, v: string | undefined, href?: string) => {
    if (v) {
      rows.push({ k, v, href });
    }
  };
  const release = tags['meta.helm.sh/release-name'];
  const releaseNs = tags['meta.helm.sh/release-namespace'];
  add('Helm release', release && (releaseNs ? `${releaseNs}/${release}` : release));
  add('Helm chart', tags['helm.sh/chart']);
  add('App version', tags['app.kubernetes.io/version']);
  add('Part of', tags['app.kubernetes.io/part-of']);
  add('Managed by', tags['app.kubernetes.io/managed-by']);
  const addon = tags['addons.oam.dev/name'];
  const addonVersion = tags['addons.oam.dev/version'];
  add('KubeVela addon', addon && (addonVersion ? `${addon} ${addonVersion}` : addon));
  add('Addon registry', tags['addons.oam.dev/registry']);
  const bundle = tags['gateway.networking.k8s.io/bundle-version'];
  const channel = tags['gateway.networking.k8s.io/channel'];
  add('Gateway API bundle', bundle && (channel ? `${bundle} (${channel} channel)` : bundle));
  const generator = tags['controller-gen.kubebuilder.io/version'];
  add('Generated by', generator && `controller-gen ${generator}`);
  // Set on CRDs in Kubernetes-owned groups; the value is the approving PR.
  const approval = tags['api-approved.kubernetes.io'];
  add('API approval', approval, /^https?:\/\//.test(approval ?? '') ? approval : undefined);
  return rows;
}
