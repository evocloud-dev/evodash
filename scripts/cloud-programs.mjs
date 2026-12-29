/**
 * Writes src/data/cloudPrograms.json: what the Install button on the
 * Infrastructure page puts on a cluster. To move to newer versions:
 *
 *   node scripts/cloud-programs.mjs <Flux version> <tofu-controller version>
 *   node scripts/cloud-programs.mjs 2.10.2 0.17.0
 *
 * It is shipped in the plugin because GitHub does not let a page on another
 * site read these files. Check OLDEST_KUBERNETES in src/k8s/cloudSetup.ts too:
 * a newer Flux can need a newer Kubernetes.
 */
import yaml from 'js-yaml';
import { writeFileSync } from 'node:fs';

const [flux, tofu] = process.argv.slice(2);
if (!flux || !tofu) {
  console.error('Usage: node scripts/cloud-programs.mjs <Flux version> <tofu-controller version>');
  process.exit(1);
}

/** Where each kind is written, and whether that is inside a namespace. */
const KINDS = {
  Namespace: ['namespaces', false],
  CustomResourceDefinition: ['customresourcedefinitions', false],
  ClusterRole: ['clusterroles', false],
  ClusterRoleBinding: ['clusterrolebindings', false],
  ServiceAccount: ['serviceaccounts', true],
  ResourceQuota: ['resourcequotas', true],
  NetworkPolicy: ['networkpolicies', true],
  Service: ['services', true],
  Deployment: ['deployments', true],
  HelmRepository: ['helmrepositories', true],
  HelmRelease: ['helmreleases', true],
};

function pathOf({ apiVersion, kind, metadata }) {
  if (!KINDS[kind]) {
    throw new Error(`Add ${kind} to KINDS: this version has one.`);
  }
  const [plural, isNamespaced] = KINDS[kind];
  const base = apiVersion.includes('/') ? `/apis/${apiVersion}` : `/api/${apiVersion}`;
  const inside = isNamespaced ? `/namespaces/${metadata.namespace}` : '';
  return `${base}${inside}/${plural}/${metadata.name}`;
}

async function read(version, url) {
  const answer = await fetch(url);
  if (!answer.ok) {
    throw new Error(`${url} answered ${answer.status}`);
  }
  const objects = yaml.loadAll(await answer.text()).filter(Boolean);
  return { version, url, objects: objects.map(object => ({ path: pathOf(object), object })) };
}

const programs = {
  flux: await read(flux, `https://github.com/fluxcd/flux2/releases/download/v${flux}/install.yaml`),
  tofu: await read(
    tofu,
    `https://raw.githubusercontent.com/flux-iac/tofu-controller/v${tofu}/docs/release.yaml`
  ),
};
writeFileSync('src/data/cloudPrograms.json', `${JSON.stringify(programs)}\n`);
Object.entries(programs).forEach(([id, { version, objects }]) =>
  console.log(`${id} ${version}: ${objects.length} objects`)
);
