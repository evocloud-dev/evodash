/**
 * Loading the built-in kinds for the catalog, and one built-in schema for the
 * detail view. See k8s/builtinSchemas.ts for what is read and why the schemas
 * wait until a kind is opened.
 */
import React from 'react';
import {
  BuiltinResource,
  fetchBuiltinSchema,
  fetchDiscovery,
  fetchKubernetesVersion,
} from '../../k8s/builtinSchemas';
import { OpenAPIV3Schema } from '../../k8s/crdSchema';
import { fetchWorkloads, Workload } from '../../k8s/workloads';

export interface BuiltinsState {
  resources: BuiltinResource[];
  kubernetesVersion: string | null;
  loading: boolean;
  /** Why discovery failed. The catalog still shows its CRDs when it does. */
  error: string | null;
}

/**
 * Discovery, once per session. Built-in kinds change only when the cluster is
 * upgraded, and reading them is some forty requests, so a page revisited keeps
 * what it read. A failure is not kept, so the next visit tries again.
 */
let discoveryCache: Promise<{ resources: BuiltinResource[]; version: string | null }> | null = null;

function loadDiscovery() {
  if (!discoveryCache) {
    discoveryCache = Promise.all([fetchDiscovery(), fetchKubernetesVersion()]).then(
      ([resources, version]) => ({ resources, version })
    );
    discoveryCache.catch(() => (discoveryCache = null));
  }
  return discoveryCache;
}

export function useBuiltinResources(enabled = true): BuiltinsState {
  const [state, setState] = React.useState<BuiltinsState>({
    resources: [],
    kubernetesVersion: null,
    loading: enabled,
    error: null,
  });
  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    let live = true;
    loadDiscovery().then(
      ({ resources, version }) =>
        live && setState({ resources, kubernetesVersion: version, loading: false, error: null }),
      err =>
        live &&
        setState({
          resources: [],
          kubernetesVersion: null,
          loading: false,
          error: err?.message || String(err),
        })
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return state;
}

/**
 * The cluster's workloads, kept for a minute: the catalog and its side panel
 * both ask, and a minute is short enough that an upgrade shows on the next
 * visit. A failure is not kept.
 */
let workloadsCache: { at: number; promise: Promise<Workload[]> } | null = null;

function loadWorkloads(): Promise<Workload[]> {
  if (!workloadsCache || Date.now() - workloadsCache.at > 60_000) {
    const promise = fetchWorkloads();
    workloadsCache = { at: Date.now(), promise };
    promise.catch(() => (workloadsCache = null));
  }
  return workloadsCache.promise;
}

/**
 * Every Deployment, DaemonSet and StatefulSet, for reading versions off their
 * images; empty until loaded, and empty for good when they cannot be listed,
 * since a missing version badge is all that costs.
 */
export function useWorkloads(enabled: boolean): Workload[] {
  const [workloads, setWorkloads] = React.useState<Workload[]>([]);
  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    let live = true;
    loadWorkloads().then(
      list => live && setWorkloads(list),
      () => live && setWorkloads([])
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return workloads;
}

export interface BuiltinSchemaState {
  schema?: OpenAPIV3Schema;
  loading: boolean;
  error: string | null;
}

/** The schema of one built-in kind's version, fetched when asked for. */
export function useBuiltinSchema(
  target: { group: string; version: string; kind: string } | null
): BuiltinSchemaState {
  const [state, setState] = React.useState<BuiltinSchemaState>({ loading: false, error: null });
  const group = target?.group;
  const version = target?.version;
  const kind = target?.kind;
  React.useEffect(() => {
    if (group === undefined || !version || !kind) {
      setState({ loading: false, error: null });
      return;
    }
    let live = true;
    setState({ loading: true, error: null });
    fetchBuiltinSchema(group, version, kind).then(
      schema =>
        live &&
        setState(
          schema
            ? { schema, loading: false, error: null }
            : {
                loading: false,
                error: `The API server's OpenAPI document has no schema for ${kind}.`,
              }
        ),
      err => live && setState({ loading: false, error: err?.message || String(err) })
    );
    return () => {
      live = false;
    };
  }, [group, version, kind]);
  return state;
}
