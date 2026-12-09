/**
 * The programs running on the cluster, as far as the Schema Catalog needs them:
 * which images each Deployment, DaemonSet and StatefulSet runs, and its labels.
 *
 * Read so a project whose CRDs record no version can still show one. Cilium,
 * for one, creates its CRDs from its operator at start-up, with no Helm labels
 * on them, but its operator's image says `operator-generic:v1.18.2` plainly.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';

export type WorkloadKind = 'Deployment' | 'DaemonSet' | 'StatefulSet';

export interface Workload {
  kind: WorkloadKind;
  namespace: string;
  name: string;
  labels: Record<string, string>;
  /** Its containers' images, init containers left out. */
  images: string[];
  /** API groups of whatever created it: `rabbitmq.com` for a RabbitmqCluster's StatefulSet. */
  ownerGroups: string[];
  /** The service account it runs as. */
  serviceAccount: string;
}

const LISTS: [WorkloadKind, string][] = [
  ['Deployment', 'deployments'],
  ['DaemonSet', 'daemonsets'],
  ['StatefulSet', 'statefulsets'],
];

interface RawWorkload {
  metadata?: {
    name?: string;
    namespace?: string;
    labels?: Record<string, string>;
    ownerReferences?: { apiVersion?: string }[];
  };
  spec?: {
    template?: { spec?: { containers?: { image?: string }[]; serviceAccountName?: string } };
  };
}

/** One list response, shaped. */
export function workloadsOf(
  kind: WorkloadKind,
  list: { items?: RawWorkload[] } | null
): Workload[] {
  return (list?.items ?? []).map(item => ({
    kind,
    namespace: item.metadata?.namespace ?? '',
    name: item.metadata?.name ?? '',
    labels: item.metadata?.labels ?? {},
    images: (item.spec?.template?.spec?.containers ?? []).map(c => c.image ?? '').filter(Boolean),
    serviceAccount: item.spec?.template?.spec?.serviceAccountName || 'default',
    ownerGroups: (item.metadata?.ownerReferences ?? []).map(
      o => (o.apiVersion ?? '').split('/')[0]
    ),
  }));
}

/**
 * Every workload in every namespace. A kind the user may not list is skipped,
 * so a role that can read Deployments but not DaemonSets still gets an answer;
 * only when none of the three can be read does this fail.
 */
export async function fetchWorkloads(): Promise<Workload[]> {
  const results = await Promise.allSettled(
    LISTS.map(([, plural]) => request(`/apis/apps/v1/${plural}`))
  );
  if (results.every(r => r.status === 'rejected')) {
    throw (results[0] as PromiseRejectedResult).reason;
  }
  return results.flatMap((r, i) =>
    r.status === 'fulfilled' ? workloadsOf(LISTS[i][0], r.value) : []
  );
}
