/**
 * Which program runs each API group, read from who may do what.
 *
 * A custom resource's status is written by its controller and nobody else, so
 * the service account allowed to write it names the program behind the group.
 * This holds whatever either is called: nothing in `postgresql.cnpg.io` spells
 * "cloudnative-pg", but CloudNativePG's account may write `clusters/status`.
 *
 * Accounts allowed everything (`apiGroups: ['*']` — Flux, dashboards, backup
 * tools) say nothing about who runs what, and are left out.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';

export interface Controller {
  /** The API group it runs. */
  group: string;
  /** The service account it runs as. */
  namespace: string;
  serviceAccount: string;
}

interface RawRole {
  metadata?: { name?: string };
  rules?: { apiGroups?: string[]; resources?: string[]; verbs?: string[] }[] | null;
}

interface RawBinding {
  roleRef?: { kind?: string; name?: string };
  subjects?: { kind?: string; name?: string; namespace?: string }[] | null;
}

/** The API groups whose status a role may write. */
function groupsRunBy(role: RawRole): string[] {
  return (role.rules ?? [])
    .filter(
      rule =>
        rule.verbs?.some(v => v === '*' || v === 'update' || v === 'patch') &&
        rule.resources?.some(r => r === '*' || r.endsWith('/status'))
    )
    .flatMap(rule => rule.apiGroups ?? [])
    .filter(g => g !== '' && g !== '*');
}

export function controllersOf(
  roles: { items?: RawRole[] } | null,
  bindings: { items?: RawBinding[] } | null
): Controller[] {
  const groups = new Map((roles?.items ?? []).map(r => [r.metadata?.name ?? '', groupsRunBy(r)]));
  return (bindings?.items ?? []).flatMap(b =>
    b.roleRef?.kind !== 'ClusterRole'
      ? []
      : (b.subjects ?? [])
          .filter(s => s.kind === 'ServiceAccount')
          .flatMap(s =>
            (groups.get(b.roleRef?.name ?? '') ?? []).map(group => ({
              group,
              namespace: s.namespace ?? '',
              serviceAccount: s.name ?? '',
            }))
          )
  );
}

/** Needs leave to read cluster roles and their bindings; fails without it. */
export async function fetchControllers(): Promise<Controller[]> {
  const base = '/apis/rbac.authorization.k8s.io/v1';
  const [roles, bindings] = await Promise.all([
    request(`${base}/clusterroles`),
    request(`${base}/clusterrolebindings`),
  ]);
  return controllersOf(roles, bindings);
}
