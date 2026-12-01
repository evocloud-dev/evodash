/**
 * A kind's schema as a JSON Schema file an editor can validate YAML against.
 *
 * Kubernetes publishes OpenAPI v3, which is close to JSON Schema but not the
 * same: `nullable`, the `x-kubernetes-*` extensions and int-or-string have no
 * JSON Schema meaning, so an editor would ignore or misread them. This turns
 * one into the other, the way kubeconform's and schemas.fluxoperator.dev's
 * published schemas are made, so the file works with yaml-language-server —
 * the engine behind the YAML extension for VS Code and most other editors.
 *
 * Strict by default: an object that lists its fields rejects any other, so a
 * misspelt `replcias` is flagged instead of silently dropped by the API server.
 */
import { OpenAPIV3Schema } from './crdSchema';

type Raw = Record<string, any>;

const COMBINATORS = ['anyOf', 'oneOf', 'allOf'] as const;

/**
 * One node, converted.
 *
 * `inBranch` is set inside anyOf/oneOf/allOf. A branch there often lists only
 * some of the fields (`required: [a]` in one, `[b]` in another), so making it
 * strict would reject every valid object; only the node that owns the fields
 * closes them off.
 */
function convert(node: Raw, inBranch: boolean): Raw {
  const out: Raw = {};
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('x-kubernetes-') || key === 'nullable') {
      continue;
    }
    if (key === 'properties' && value && typeof value === 'object') {
      out.properties = {};
      for (const [name, child] of Object.entries(value as Raw)) {
        out.properties[name] = convert(child as Raw, false);
      }
    } else if (key === 'items' && value && typeof value === 'object') {
      out.items = convert(value as Raw, false);
    } else if (key === 'additionalProperties' && value && typeof value === 'object') {
      out.additionalProperties = convert(value as Raw, false);
    } else if ((COMBINATORS as readonly string[]).includes(key) && Array.isArray(value)) {
      out[key] = value.map(branch => convert(branch as Raw, true));
    } else if (key === 'not' && value && typeof value === 'object') {
      out.not = convert(value as Raw, true);
    } else {
      out[key] = value;
    }
  }

  if (node['x-kubernetes-int-or-string']) {
    // `replicas: 3` and `maxSurge: 25%` are both valid; JSON Schema has to say so.
    delete out.type;
    delete out.format;
    out.anyOf = [{ type: 'integer' }, { type: 'string' }, ...(out.anyOf ?? [])];
  } else if (node.nullable && typeof out.type === 'string') {
    out.type = [out.type, 'null'];
  }

  const open = node['x-kubernetes-preserve-unknown-fields'] === true;
  if (out.properties && out.additionalProperties === undefined && !open && !inBranch) {
    out.additionalProperties = false;
  }
  return out;
}

/** A file name that says which kind and version it is, e.g. `deployment-apps-v1.json`. */
export function jsonSchemaFileName(kind: string, group: string, version: string): string {
  return `${kind.toLowerCase()}-${group || 'core'}-${version}.json`;
}

/** The comment that points yaml-language-server at a schema file beside the manifest. */
export function yamlModeline(fileName: string): string {
  return `# yaml-language-server: $schema=./${fileName}`;
}

/**
 * The whole document. `apiVersion` and `kind` are pinned to this kind's values
 * and made required: CRD schemas rarely say so themselves, and a manifest
 * pointed at the wrong schema should be caught on its first two lines.
 */
export function toJsonSchema(
  schema: OpenAPIV3Schema,
  kind: string,
  apiVersion: string
): Record<string, unknown> {
  const body = convert(schema as Raw, false);
  const properties: Raw = {
    ...(body.properties ?? {}),
    apiVersion: {
      type: 'string',
      enum: [apiVersion],
      description: body.properties?.apiVersion?.description,
    },
    kind: { type: 'string', enum: [kind], description: body.properties?.kind?.description },
  };
  // `metadata` is free-form in most CRD schemas; leave it so, rather than strict-and-empty.
  if (!properties.metadata) {
    properties.metadata = { type: 'object' };
  }
  const required = Array.from(new Set(['apiVersion', 'kind', ...(body.required ?? [])]));
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: `${kind} (${apiVersion})`,
    ...body,
    type: 'object',
    properties,
    required,
    ...((schema as Raw)['x-kubernetes-preserve-unknown-fields'] === true
      ? {}
      : { additionalProperties: body.additionalProperties ?? false }),
  };
}
