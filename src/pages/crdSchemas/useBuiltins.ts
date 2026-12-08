/**
 * Loading the built-in kinds for the catalog, and one built-in schema for the
 * detail view. See k8s/builtinSchemas.ts for what is read and why the schemas
 * wait until a kind is opened.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import React from 'react';
import {
  BuiltinResource,
  fetchBuiltinSchema,
  fetchDiscovery,
  fetchKubernetesVersion,
} from '../../k8s/builtinSchemas';
import { fetchControllers } from '../../k8s/controllers';
import { OpenAPIV3Schema } from '../../k8s/crdSchema';
import { fetchHelmReleases } from '../../k8s/helmReleases';
import { fetchWorkloads } from '../../k8s/workloads';
import { RecordedProject, recordedProjects } from './projects';
import type { Programs } from './runningVersions';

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
 * The list, or an empty one when it cannot be read or takes too long: no
 * permission, or a cluster without Flux. So waiting on it always ends.
 */
function orEmpty<T>(list: Promise<T[]>): Promise<T[]> {
  const late = new Promise<T[]>(resolve => setTimeout(() => resolve([]), 10_000));
  return Promise.race([list, late]).catch(() => []);
}

/**
 * What is running, who runs what and what Flux installed, kept for a minute:
 * the catalog and its side panel both ask, and a minute is short enough that an
 * upgrade shows on the next visit.
 */
let programsCache: { at: number; promise: Promise<Programs> } | null = null;

function loadPrograms(): Promise<Programs> {
  if (!programsCache || Date.now() - programsCache.at > 60_000) {
    const promise = Promise.all([
      orEmpty(fetchWorkloads()),
      orEmpty(fetchHelmReleases()),
      orEmpty(fetchControllers()),
    ]).then(([workloads, releases, controllers]) => ({ workloads, releases, controllers }));
    programsCache = { at: Date.now(), promise };
  }
  return programsCache.promise;
}

/** Every CRD's labels, without the schemas: kilobytes where the full list is megabytes. */
async function fetchProjects(): Promise<Map<string, RecordedProject>> {
  const list = await request('/apis/apiextensions.k8s.io/v1/customresourcedefinitions', {
    headers: { Accept: 'application/json;as=PartialObjectMetadataList;g=meta.k8s.io;v=v1' },
  });
  return recordedProjects(
    (list?.items ?? []).map(
      (i: { metadata: { name: string; labels?: object; annotations?: object } }) => ({
        name: i.metadata.name,
        tags: { ...i.metadata.labels, ...i.metadata.annotations },
      })
    )
  );
}

/**
 * Every project on the cluster, for a page that loaded only one CRD; null until
 * loaded. Empty when it cannot be read, leaving that CRD to speak for itself.
 */
export function useProjects(enabled: boolean): Map<string, RecordedProject> | null {
  const [projects, setProjects] = React.useState<Map<string, RecordedProject> | null>(null);
  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    let live = true;
    fetchProjects().then(
      loaded => live && setProjects(loaded),
      () => live && setProjects(new Map())
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return projects;
}

/** The cluster's programs, for reading versions off; null until loaded. */
export function usePrograms(enabled: boolean): Programs | null {
  const [programs, setPrograms] = React.useState<Programs | null>(null);
  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    let live = true;
    loadPrograms().then(loaded => live && setPrograms(loaded));
    return () => {
      live = false;
    };
  }, [enabled]);
  return programs;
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
