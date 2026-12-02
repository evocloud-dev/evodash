/**
 * A project's version read from the programs it runs, for when its CRDs record
 * none.
 *
 * Helm leaves a version on the CRDs it installs. Plenty of tools do not install
 * their CRDs through Helm: Cilium's operator creates them at start-up,
 * KubeVela's installer applies them bare. Their running program still says
 * which release it is, in its image tag, so that is read instead.
 *
 * Wrong is worse than blank here, since a reader takes the badge at its word.
 * So each rule below only answers when it is sure, and the next one is tried
 * only when it is not:
 *
 * 1. The project's main program, named in {@link MAIN_IMAGES}: `vela-core`,
 *    Cilium's agent or operator. Its tag is the release.
 * 2. The `app.kubernetes.io/version` label on the project's own workloads,
 *    which Helm-installed workloads carry.
 * 3. Images whose path names the project, but only if they all carry the same
 *    tag. Kubescape's images, versioned one by one, never agree, and give no
 *    answer rather than a random one.
 */
import type { Workload } from '../../k8s/workloads';
import { commonVersion, known } from './projects';

/**
 * Each project's main program, matched against the image path without its
 * registry or tag. Only programs whose tag is the project's release belong
 * here: Kubescape's operator, versioned apart from Kubescape, does not.
 */
const MAIN_IMAGES: Record<string, RegExp> = {
  KubeVela: /(^|\/)vela-core$/,
  Cilium: /(^|\/)cilium\/(cilium|operator(-[a-z]+)?)$/,
  Kyverno: /(^|\/)kyverno\/kyverno$/,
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
};

/** `v1.18.2`, `1.0.0-rc.3` — not `latest`, not `1.27-alpine`, not a commit. */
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
  const { tag } = splitImage(image);
  // `1.27-alpine` fits the pattern but names a base image's flavour, not a
  // release. A pre-release suffix ends in a number (`-rc.3`, `-beta1`), so a
  // tag ending in a bare word is not taken.
  if (!tag || !RELEASE.test(tag) || /-[a-z]+$/i.test(tag)) {
    return null;
  }
  return tag;
}

export interface RunningVersion {
  version: string;
  /** Where it was read, for the badge's tooltip and the Source panel. */
  from: string;
}

function where(w: Workload): string {
  return `${w.kind} ${w.namespace}/${w.name}`;
}

/** See the module comment for the three rules and their order. */
export function runningVersionOf(project: string, workloads: Workload[]): RunningVersion | null {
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

  const named = workloads.flatMap(w =>
    w.images
      .filter(img =>
        imagePath(img)
          .split('/')
          .some(segment => known(segment) === project)
      )
      .map(img => ({ w, img, version: imageVersion(img) }))
  );
  const tags = new Set(named.map(n => n.version));
  if (named.length > 0 && tags.size === 1 && named[0].version) {
    return {
      version: named[0].version,
      from: `the images of its ${named.length === 1 ? 'workload' : 'workloads'}, e.g. ${where(
        named[0].w
      )} (${named[0].img})`,
    };
  }
  return null;
}

/** {@link runningVersionOf} for each project named; those with no answer are left out. */
export function runningVersions(
  projects: string[],
  workloads: Workload[]
): Map<string, RunningVersion> {
  const out = new Map<string, RunningVersion>();
  for (const p of projects) {
    const v = runningVersionOf(p, workloads);
    if (v) {
      out.set(p, v);
    }
  }
  return out;
}
