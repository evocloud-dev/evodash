/**
 * The kinds the API server serves that no CRD describes: Pod, Deployment,
 * ConfigMap and the rest of Kubernetes itself, plus any aggregated API.
 *
 * Two sources, read as late as possible because one of them is large:
 *
 * - Discovery (`/api/v1`, `/apis/<group>/<version>`) says which kinds exist,
 *   their scope and short names. A few kilobytes per group, so the catalog
 *   reads all of it up front.
 * - OpenAPI v3 (`/openapi/v3/...`) carries the schemas. One document per
 *   group-version, and the core one runs past a megabyte, so a schema is only
 *   fetched when someone opens that kind.
 *
 * Built-in schemas share their pieces by reference (`$ref`) where a CRD's
 * schema is written out in full. {@link resolveSchema} inlines them, so the
 * field tree in crdSchema.ts reads both the same way.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { OpenAPIV3Schema } from './crdSchema';

/** One kind as discovery lists it. */
export interface BuiltinResource {
  /** `''` for the core group. */
  group: string;
  version: string;
  kind: string;
  /** The resource name — what `kubectl get` takes. */
  plural: string;
  namespaced: boolean;
  shortNames: string[];
  categories: string[];
  /** Whether discovery names this version as the group's preferred one. */
  preferred: boolean;
}

interface RawResource {
  name: string;
  kind: string;
  namespaced?: boolean;
  shortNames?: string[];
  categories?: string[];
}

interface RawGroup {
  name: string;
  versions?: { groupVersion: string; version: string }[];
  preferredVersion?: { version: string };
}

function resourcesOf(
  group: string,
  version: string,
  preferred: boolean,
  list: { resources?: RawResource[] } | null
): BuiltinResource[] {
  return (
    (list?.resources ?? [])
      // Subresources (`pods/log`, `deployments/scale`) are not kinds of their own.
      .filter(r => !r.name.includes('/'))
      .map(r => ({
        group,
        version,
        kind: r.kind,
        plural: r.name,
        namespaced: !!r.namespaced,
        shortNames: r.shortNames ?? [],
        categories: r.categories ?? [],
        preferred,
      }))
  );
}

/**
 * Every kind discovery lists, CRD groups included — the caller knows which
 * groups its CRDs cover and leaves those out. A group-version that fails to
 * answer (an aggregated API whose server is down, typically) is skipped rather
 * than failing the lot.
 */
export async function fetchDiscovery(): Promise<BuiltinResource[]> {
  const [core, apis] = await Promise.all([request('/api/v1'), request('/apis')]);
  const out = resourcesOf('', 'v1', true, core);
  const groups: RawGroup[] = apis?.groups ?? [];
  const lists = await Promise.allSettled(
    groups.flatMap(g =>
      (g.versions ?? []).map(async v => {
        const list = await request(`/apis/${v.groupVersion}`);
        return resourcesOf(g.name, v.version, g.preferredVersion?.version === v.version, list);
      })
    )
  );
  for (const result of lists) {
    if (result.status === 'fulfilled') {
      out.push(...result.value);
    }
  }
  return out;
}

/** The server's Kubernetes release, e.g. `v1.37.0`, or null if it will not say. */
export async function fetchKubernetesVersion(): Promise<string | null> {
  try {
    const v = await request('/version');
    return typeof v?.gitVersion === 'string' ? v.gitVersion : null;
  } catch {
    return null;
  }
}

/* ----------------------------------------------------------------- schemas */

type Raw = Record<string, any>;

/** The component a schema points at, through `$ref` or a one-item `allOf` wrapper. */
function refName(schema: Raw): string | undefined {
  const ref: unknown =
    schema.$ref ?? (schema.allOf?.length === 1 ? schema.allOf[0]?.$ref : undefined);
  return typeof ref === 'string' ? ref.replace('#/components/schemas/', '') : undefined;
}

/**
 * A schema with every reference written out in place.
 *
 * The wrapper's own description and default win over the target's: a field's
 * description says what that field is for, the target's what the type is in
 * general. A type that contains itself (JSONSchemaProps, in the CRD API) stops
 * at the second visit and is shown as a free-form object.
 */
export function resolveSchema(
  schema: Raw | undefined,
  components: Record<string, Raw>,
  stack: string[] = []
): OpenAPIV3Schema {
  if (!schema) {
    return {};
  }
  const ref = refName(schema);
  if (ref) {
    const target = components[ref];
    const wrapper: Raw = { ...schema };
    delete wrapper.$ref;
    delete wrapper.allOf;
    if (!target || stack.includes(ref)) {
      return {
        type: 'object',
        description: wrapper.description ?? target?.description,
        'x-kubernetes-preserve-unknown-fields': true,
      };
    }
    return resolveSchema({ ...target, ...wrapper }, components, [...stack, ref]);
  }

  const { properties, items, additionalProperties } = schema;
  const out: OpenAPIV3Schema = { ...schema };
  delete (out as Raw).allOf;
  delete out.properties;
  delete out.items;
  delete out.additionalProperties;
  if (properties) {
    out.properties = {};
    for (const key of Object.keys(properties)) {
      out.properties[key] = resolveSchema(properties[key], components, stack);
    }
  }
  if (items) {
    out.items = resolveSchema(items, components, stack);
  }
  if (additionalProperties !== undefined) {
    out.additionalProperties =
      typeof additionalProperties === 'object'
        ? resolveSchema(additionalProperties, components, stack)
        : additionalProperties;
  }
  return out;
}

/** Find a kind's schema among a document's components. */
export function findKindSchema(
  components: Record<string, Raw>,
  group: string,
  version: string,
  kind: string
): OpenAPIV3Schema | undefined {
  const name = Object.keys(components).find(key =>
    (components[key]['x-kubernetes-group-version-kind'] ?? []).some(
      (gvk: Raw) => (gvk.group ?? '') === group && gvk.version === version && gvk.kind === kind
    )
  );
  return name ? resolveSchema(components[name], components, [name]) : undefined;
}

/**
 * The OpenAPI index, then each document, fetched once per session. The
 * documents are addressed by content hash, so a cached one is never stale for
 * the URL it was fetched under.
 */
let indexCache: Promise<Record<string, { serverRelativeURL: string }>> | null = null;
const documentCache = new Map<string, Promise<Raw>>();

function openApiDocument(group: string, version: string): Promise<Raw> {
  const key = group ? `apis/${group}/${version}` : `api/${version}`;
  let doc = documentCache.get(key);
  if (!doc) {
    if (!indexCache) {
      indexCache = request('/openapi/v3').then((r: Raw) => r?.paths ?? {});
      // A failed index is not remembered, so the next attempt asks again.
      indexCache.catch(() => (indexCache = null));
    }
    doc = indexCache.then(paths => {
      const url = paths[key]?.serverRelativeURL;
      if (!url) {
        throw new Error(`The API server publishes no OpenAPI document for ${key}`);
      }
      return request(url);
    });
    documentCache.set(key, doc);
    doc.catch(() => documentCache.delete(key));
  }
  return doc;
}

/** One built-in kind's schema, references resolved. */
export async function fetchBuiltinSchema(
  group: string,
  version: string,
  kind: string
): Promise<OpenAPIV3Schema | undefined> {
  const doc = await openApiDocument(group, version);
  return findKindSchema(doc?.components?.schemas ?? {}, group, version, kind);
}
