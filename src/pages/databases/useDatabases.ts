/**
 * Every list the Databases page is built from, watched.
 *
 * A dozen kinds from nine operators, most of which any one cluster lacks. A
 * kind that is not installed answers 404 and is passed over in silence; one
 * that may not be read is named, because a database missing from this page for
 * want of a permission would otherwise look like a database that is not there.
 */
import { K8s } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import {
  Database,
  DATABASE_KINDS,
  DatabaseKind,
  DatabaseLists,
  databasesOf,
  SUPPORT_KINDS,
} from '../../k8s/databases';
import { allNotFound, isForbidden, isNotFound, ListQuery, queryError } from '../../ui/chrome';

type UseList = () => ListQuery;

/**
 * The hooks, called in the same order on every render: the kinds are fixed at
 * load, so the order never changes.
 */
const DATABASE_HOOKS = Object.entries(DATABASE_KINDS).map(
  ([key, cls]) =>
    [key as DatabaseKind, cls.kind, () => cls.useList() as unknown as ListQuery] as [
      DatabaseKind,
      string,
      UseList
    ]
);

export interface Unreadable {
  what: string;
  reason: string;
}

export interface DatabasesResult {
  databases: Database[];
  loading: boolean;
  /** None of the kinds exist: no database operator is installed. */
  notInstalled: boolean;
  /** Kinds that exist and could not be read. */
  unreadable: Unreadable[];
  /** The database lists, for the live badge. */
  queries: ListQuery[];
}

export function useDatabases(): DatabasesResult {
  const lists = DATABASE_HOOKS.map(([key, kind, useList]) => ({ key, kind, query: useList() }));

  const statefulSets = K8s.ResourceClasses.StatefulSet.useList() as unknown as ListQuery;
  const services = K8s.ResourceClasses.Service.useList() as unknown as ListQuery;
  const poolers = SUPPORT_KINDS.poolers.useList() as unknown as ListQuery;
  const nodePools = SUPPORT_KINDS.nodePools.useList() as unknown as ListQuery;
  const podSets = SUPPORT_KINDS.podSets.useList() as unknown as ListQuery;

  const queries = lists.map(l => l.query);
  const inputs = [
    ...queries.map(q => q.items),
    statefulSets.items,
    services.items,
    poolers.items,
    nodePools.items,
    podSets.items,
  ];

  const databases = React.useMemo(() => {
    const byKind: DatabaseLists = {};
    for (const { key, query } of lists) {
      byKind[key] = query.items;
    }
    return databasesOf(byKind, {
      statefulSets: statefulSets.items,
      services: services.items,
      poolers: poolers.items ?? [],
      nodePools: nodePools.items ?? [],
      podSets: podSets.items ?? [],
    });
    // The lists themselves, which keep their identity until they change. `lists`
    // is a new array on every render.
  }, inputs);

  const unreadable = [
    ...lists.map(l => ({ what: l.kind, error: queryError(l.query) })),
    { what: 'StatefulSet', error: queryError(statefulSets) },
    { what: 'Service', error: queryError(services) },
  ]
    .filter(({ error }) => error && !isNotFound(error))
    .map(({ what, error }) => ({
      what,
      reason: isForbidden(error) ? 'not allowed' : String(error.message ?? error),
    }));

  return {
    databases,
    // Whatever has arrived is shown: one slow kind must not hold back the rest.
    // The two lists behind them are waited for, or every count and state would
    // be wrong for a moment.
    loading:
      (databases.length === 0 && queries.some(q => q.isLoading)) ||
      statefulSets.isLoading ||
      services.isLoading,
    notInstalled: allNotFound(queries),
    unreadable,
    queries,
  };
}
