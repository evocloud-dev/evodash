/**
 * A project's version read from the programs it runs, for when its CRDs record
 * none.
 *
 * Helm leaves a version on the CRDs it installs. Plenty of tools do not install
 * their CRDs through Helm: Cilium's operator creates them at start-up,
 * KubeVela's installer applies them bare. Their running program still says
 * which release it is, in its image tag, so that is read instead.
 *
 * What is tried, in order:
 *
 * 1. For a project the plugin knows, its main program ({@link MAIN_IMAGES}) or
 *    the version label on its workloads.
 * 2. Its programs, found by who runs its API groups ({@link byController}),
 *    then by name ({@link byName}), as long as they agree on one version.
 * 3. The version Flux installed ({@link versionFromFlux}).
 * 4. Its programs again, when they disagree and Flux does not settle it: the
 *    version most of them run, and the newest of those that tie. The tooltip
 *    says so.
 *
 * EvoCloud's own CRD ships with this plugin and has no program to find, so the
 * plugin's version is its version.
 *
 * When all of that comes up empty, {@link projectBadge} shows the API version,
 * which every kind has. So a project always shows something.
 */
import { version as PLUGIN_VERSION } from '../../../package.json';
import type { Controller } from '../../k8s/controllers';
import type { HelmReleaseInfo } from '../../k8s/helmReleases';
import type { Workload } from '../../k8s/workloads';
import { commonVersion, CrdTags, groupDomain, isKnownProject, known } from './projects';

/** A project, and what there is to find its program by. */
export interface ProjectRef {
  name: string;
  /** The API groups of its kinds. */
  groups: string[];
  /** The labels and annotations of its CRDs. */
  tags: CrdTags[];
}

/** What is running on the cluster, what Flux installed there, and who runs which API group. */
export interface Programs {
  workloads: Workload[];
  releases: HelmReleaseInfo[];
  controllers: Controller[];
}

/**
 * Each project's main program, matched against the image path without its
 * registry or tag. Only programs whose tag is the project's release belong
 * here: Kubescape's operator, versioned apart from Kubescape, does not.
 */
const MAIN_IMAGES: Record<string, RegExp> = {
  KubeVela: /(^|\/)vela-core$/,
  Cilium: /(^|\/)cilium\/(cilium|operator(-[a-z]+)?)$/,
  Kyverno: /(^|\/)kyverno\/kyverno$/,
  Kubescape: /(^|\/)kubescape\/kubescape$/,
  'cert-manager': /(^|\/)cert-manager-controller$/,
  Argo: /(^|\/)argoproj\/argocd$/,
  Istio: /(^|\/)istio\/pilot$/,
  'Prometheus Operator': /(^|\/)prometheus-operator\/prometheus-operator$/,
  KEDA: /(^|\/)kedacore\/keda$/,
  'External Secrets': /(^|\/)external-secrets\/external-secrets$/,
  Crossplane: /(^|\/)crossplane\/crossplane$/,
  Velero: /(^|\/)velero\/velero$/,
  Traefik: /(^|\/)traefik$/,
  MetalLB: /(^|\/)metallb\/controller$/,
  Longhorn: /(^|\/)longhornio\/longhorn-manager$/,
  Tekton: /(^|\/)tektoncd\/pipeline\/cmd\/controller$/,
  'Cluster API': /(^|\/)cluster-api-controller$/,
  'Volume Snapshots': /(^|\/)snapshot-controller$/,
};

/** `v1.18.2`, `1.0.0-rc.3` — not `latest`, not a commit. */
const RELEASE = /^v?\d+\.\d+(\.\d+)?([-+][0-9A-Za-z.-]*)?$/;

function splitImage(image: string): { path: string; tag: string | null } {
  const noDigest = image.split('@')[0];
  const slash = noDigest.lastIndexOf('/');
  const colon = noDigest.lastIndexOf(':');
  const hasTag = colon > slash;
  let path = (hasTag ? noDigest.slice(0, colon) : noDigest).toLowerCase();
  // The registry is the first segment when it looks like a host.
  const first = path.split('/')[0];
  if (path.includes('/') && (first.includes('.') || first.includes(':') || first === 'localhost')) {
    path = path.slice(first.length + 1);
  }
  return { path, tag: hasTag ? noDigest.slice(colon + 1) : null };
}

/** The image's path without registry or tag: `cilium/operator-generic`. */
export function imagePath(image: string): string {
  return splitImage(image).path;
}

/** The image's tag when it is a release number, else null. */
export function imageVersion(image: string): string | null {
  // `v1.18.2-fips` is v1.18.2 in another build. `-rc` and the like are not.
  const tag = splitImage(image).tag?.replace(/(-(?!alpha|beta|rc|dev|snapshot)[a-z]+)+$/i, '');
  return tag && RELEASE.test(tag) ? tag : null;
}

export interface RunningVersion {
  version: string;
  /** Where it was read, for the badge's tooltip and the Source panel. */
  from: string;
}

function where(w: Workload): string {
  return `${w.kind} ${w.namespace}/${w.name}`;
}

/** The version the candidates agree on, `v` or no `v`; null when they do not. */
function agreed(candidates: RunningVersion[]): RunningVersion | null {
  const versions = new Set(candidates.map(c => c.version.replace(/^v/, '')));
  return versions.size === 1 ? { version: candidates[0].version, from: candidates[0].from } : null;
}

/** Newest first, a release above its own pre-releases. */
function compareReleases(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.replace(/^v/, '').split(/-(.*)/);
    return { nums: core.split('.').map(n => parseInt(n, 10) || 0), pre: pre ?? '' };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (y.nums[i] ?? 0) - (x.nums[i] ?? 0);
    if (diff) {
      return diff;
    }
  }
  return x.pre === y.pre ? 0 : !x.pre ? -1 : !y.pre ? 1 : y.pre.localeCompare(x.pre);
}

/** The version most candidates report, the newest of any that tie. */
function likeliest(candidates: RunningVersion[]): RunningVersion {
  const sorted = [...candidates].sort((a, b) => compareReleases(a.version, b.version));
  // Sorted newest first, so the newest is the one commonVersion meets first.
  const version = commonVersion(sorted.map(c => c.version));
  const pick = sorted.find(c => c.version === version) ?? sorted[0];
  return {
    version: pick.version,
    from: `${pick.from}, the likeliest of the different versions its programs run`,
  };
}

/** What a program calls itself when it is the part that runs the tool. */
const ROLE = /-?(operator|controller-manager|controller|manager)$/;

/** A name with its role and punctuation off, so `external-dns` and `externaldns` meet. */
function plain(name: string): string {
  return name
    .toLowerCase()
    .replace(ROLE, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * The tool an API group is named after: `flagger.app` → `flagger`,
 * `externaldns.k8s.io` → `externaldns`. Deeper groups under the shared
 * Kubernetes domains (`policy.networking.k8s.io`) name a topic, not a tool.
 */
function toolOfGroup(group: string): string {
  const domain = groupDomain(group);
  const parts = domain.split('.');
  return parts.length <= 3 ? plain(parts[0]) : '';
}

/** Every name a project's program might go by. */
function toolNames(project: ProjectRef): Set<string> {
  return new Set(
    [project.name.includes('.') ? '' : plain(project.name), ...project.groups.map(toolOfGroup)]
      // Two letters match too much, and `k8s.aws` is not a tool called k8s.
      .filter(n => n.length > 2 && n !== 'k8s' && n !== 'kubernetes')
  );
}

/** Helpers that ride along in other programs' pods, with versions of their own. */
const SIDECAR =
  /(^|\/)(kube-rbac-proxy|livenessprobe|csi-(provisioner|attacher|resizer|snapshotter|node-driver-registrar)|oauth2-proxy|proxyv2|k8s-sidecar)$/;

/** A workload's own version: its main container's image, else its version label. */
function versionOfWorkload(w: Workload, names: Set<string>): RunningVersion[] {
  const own = w.images.filter(img => !SIDECAR.test(imagePath(img)) && imageVersion(img));
  const image =
    own.find(img =>
      imagePath(img)
        .split('/')
        .some(s => names.has(plain(s)))
    ) ?? own[0];
  const version = image && imageVersion(image);
  if (version) {
    return [{ version, from: `the image of ${where(w)} (${image})` }];
  }
  const label = w.labels['app.kubernetes.io/version'] ?? '';
  return RELEASE.test(label) ? [{ version: label, from: `the version label on ${where(w)}` }] : [];
}

/**
 * The workloads that may be the project's own. What a tool made is not the
 * tool: RabbitMQ's operator creates RabbitMQ servers, versioned on their own.
 */
function notMadeBy(project: ProjectRef, workloads: Workload[]): Workload[] {
  return workloads.filter(w => !w.ownerGroups.some(g => project.groups.includes(g)));
}

/** Standards others implement (Gateway API, snapshots): whoever runs it is not whose version it is. */
const STANDARD = /(^|\.)(networking\.(x-)?k8s|(group)?snapshot\.storage\.k8s)\.io$/;

/** The versions of the programs that run the project's API groups — see k8s/controllers.ts. */
function byController(project: ProjectRef, programs: Programs): RunningVersion[] {
  const accounts = new Set(
    programs.controllers
      .filter(c => project.groups.includes(c.group) && !STANDARD.test(c.group))
      .map(c => `${c.namespace}/${c.serviceAccount}`)
  );
  const names = toolNames(project);
  return notMadeBy(project, programs.workloads)
    .filter(w => accounts.has(`${w.namespace}/${w.serviceAccount}`))
    .flatMap(w => versionOfWorkload(w, names));
}

/**
 * The versions of the programs that share the project's name, surest first.
 *
 * An image that says it is the operator comes before one that may be a server
 * it runs, and an unprefixed image (`nginx:1.27.0`) never counts: those are
 * Docker's stock servers, which anyone may be running for their own ends.
 */
function byName(project: ProjectRef, workloads: Workload[]): RunningVersion[][] {
  const names = toolNames(project);
  const own = notMadeBy(project, workloads);
  const stock = (img: string) => /^(library\/)?[^/]+$|\/library\/[^/]+$/.test(imagePath(img));
  const images = own.flatMap(w =>
    w.images.flatMap(img => {
      const version = imageVersion(img);
      const segments = imagePath(img).split('/');
      return version && !stock(img)
        ? [
            {
              version,
              from: `the image of ${where(w)} (${img})`,
              last: segments[segments.length - 1],
              named: segments.some(s => names.has(plain(s)) || known(s) === project.name),
            },
          ]
        : [];
    })
  );
  return [
    // Its operator: rabbitmqoperator/cluster-operator.
    images.filter(i => i.named && ROLE.test(i.last)),
    // An image named exactly for it: fluxcd/flagger.
    images.filter(i => names.has(plain(i.last))),
    // A workload named for it, whatever its image is called.
    own
      .filter(
        w =>
          !w.images.some(stock) &&
          (names.has(plain(w.name)) || names.has(plain(w.labels['app.kubernetes.io/name'] ?? '')))
      )
      .flatMap(w => versionOfWorkload(w, names)),
    // Everything published under its name.
    images.filter(i => i.named),
  ];
}

/**
 * The version Flux installed, for a project Flux installed: by the labels its
 * Helm controller puts on the CRDs, else by the Helm release they record, else
 * by a chart of the project's name.
 */
function versionFromFlux(project: ProjectRef, releases: HelmReleaseInfo[]): RunningVersion | null {
  const candidates = (matching: HelmReleaseInfo[]): RunningVersion[] =>
    matching.flatMap(r => {
      const from = `Flux HelmRelease ${r.namespace}/${r.name} (chart ${r.chartName} ${r.chartVersion})`;
      // The program's version where the chart gives one; its own otherwise.
      const version = [r.appVersion, r.chartVersion].find(v => RELEASE.test(v));
      return version ? [{ version, from }] : [];
    });
  const names = toolNames(project);
  return (
    agreed(
      candidates(
        releases.filter(r =>
          project.tags.some(
            t =>
              t['helm.toolkit.fluxcd.io/name'] === r.name &&
              t['helm.toolkit.fluxcd.io/namespace'] === r.namespace
          )
        )
      )
    ) ??
    agreed(
      candidates(
        releases.filter(r =>
          project.tags.some(
            t =>
              t['meta.helm.sh/release-name'] === r.releaseName &&
              t['meta.helm.sh/release-namespace'] === r.releaseNamespace
          )
        )
      )
    ) ??
    agreed(candidates(releases.filter(r => names.has(plain(r.chartName)))))
  );
}

/** The version of a project's running program — see the module comment for how it is found. */
export function runningVersionOf(project: ProjectRef, programs: Programs): RunningVersion | null {
  // Kubernetes answers for itself; its groups (`apps`, `batch`) are no tool's name.
  if (project.name === 'Kubernetes') {
    return null;
  }
  // crds/appendpoint-crd.yaml: by design a CRD with no controller behind it.
  if (project.groups.includes('evocloud.dev')) {
    return {
      version: `v${PLUGIN_VERSION}`,
      from: 'the EvoCloud plugin, which ships its definitions',
    };
  }
  const sure = isKnownProject(project.name)
    ? versionOfKnown(project.name, programs.workloads)
    : null;
  if (sure) {
    return sure;
  }
  const found = [byController(project, programs), ...byName(project, programs.workloads)].filter(
    c => c.length > 0
  );
  for (const candidates of found) {
    const version = agreed(candidates);
    if (version) {
      return version;
    }
  }
  return (
    versionFromFlux(project, programs.releases) ?? (found.length > 0 ? likeliest(found[0]) : null)
  );
}

/** The main program of a project the plugin knows, else the version label on its workloads. */
function versionOfKnown(project: string, workloads: Workload[]): RunningVersion | null {
  const main = MAIN_IMAGES[project];
  if (main) {
    const hits = workloads.flatMap(w =>
      w.images
        .filter(img => main.test(imagePath(img)) && imageVersion(img))
        .map(img => ({ w, img, version: imageVersion(img) as string }))
    );
    const version = commonVersion(hits.map(h => h.version));
    const hit = hits.find(h => h.version === version);
    if (version && hit) {
      return { version, from: `the image of ${where(hit.w)} (${hit.img})` };
    }
  }

  const own = workloads.filter(
    w =>
      (known(w.labels['app.kubernetes.io/part-of']) ||
        known(w.labels['app.kubernetes.io/name']) ||
        known(w.labels['app.kubernetes.io/instance'])) === project
  );
  const labelled = own.filter(w => RELEASE.test(w.labels['app.kubernetes.io/version'] ?? ''));
  const labelVersion = commonVersion(labelled.map(w => w.labels['app.kubernetes.io/version']));
  const labelHit = labelled.find(w => w.labels['app.kubernetes.io/version'] === labelVersion);
  if (labelVersion && labelHit) {
    return { version: labelVersion, from: `the version label on ${where(labelHit)}` };
  }
  return null;
}

/**
 * The version beside a project's heading, and the tooltip saying where it is
 * from. Never blank: with no release to show, it shows the API version, marked
 * as one so it is not taken for a release.
 */
export function projectBadge(
  project: { name: string; version: string | null; apiVersion: string },
  running: RunningVersion | null
): { label: string; title: string } {
  if (project.version) {
    const by = project.name === 'Kubernetes' ? 'the cluster reports' : 'its CRDs record';
    return { label: project.version, title: `${project.name} ${project.version}, as ${by} it` };
  }
  if (running) {
    return {
      label: running.version,
      title: `${project.name} ${running.version}, read from ${running.from}. Its CRDs record no version.`,
    };
  }
  return {
    label: `API ${project.apiVersion}`,
    title: `Could not find which release of ${project.name} this is, so this is its API version`,
  };
}

/** {@link runningVersionOf} for each project given; those with no answer are left out. */
export function runningVersions(
  projects: ProjectRef[],
  programs: Programs
): Map<string, RunningVersion> {
  const out = new Map<string, RunningVersion>();
  for (const p of projects) {
    const v = runningVersionOf(p, programs);
    if (v) {
      out.set(p.name, v);
    }
  }
  return out;
}
