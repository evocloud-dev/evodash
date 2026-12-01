import { describe, expect, it, vi } from 'vitest';
import { findKindSchema, resolveSchema } from './builtinSchemas';
import { countFields } from './crdSchema';

// The module fetches through Headlamp, which does not load outside the app.
// None of these tests make a request.
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn() }));

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const components = {
  'io.k8s.api.apps.v1.Deployment': {
    description: 'Deployment enables declarative updates.',
    type: 'object',
    properties: {
      apiVersion: { type: 'string' },
      spec: {
        description: 'Desired behaviour.',
        allOf: [ref('io.k8s.api.apps.v1.DeploymentSpec')],
      },
    },
    'x-kubernetes-group-version-kind': [{ group: 'apps', kind: 'Deployment', version: 'v1' }],
  },
  'io.k8s.api.apps.v1.DeploymentSpec': {
    description: 'DeploymentSpec is the specification of the desired behavior.',
    type: 'object',
    required: ['selector'],
    properties: {
      replicas: { type: 'integer', format: 'int32' },
      selector: ref('io.k8s.apimachinery.pkg.apis.meta.v1.LabelSelector'),
      containers: { type: 'array', items: ref('io.k8s.api.core.v1.Container') },
    },
  },
  'io.k8s.apimachinery.pkg.apis.meta.v1.LabelSelector': {
    type: 'object',
    properties: {
      matchLabels: { type: 'object', additionalProperties: { type: 'string' } },
    },
  },
  'io.k8s.api.core.v1.Container': {
    type: 'object',
    properties: { name: { type: 'string' }, image: { type: 'string' } },
  },
  'io.k8s.api.core.v1.Pod': {
    type: 'object',
    properties: {},
    'x-kubernetes-group-version-kind': [{ group: '', kind: 'Pod', version: 'v1' }],
  },
  // Contains itself, as JSONSchemaProps does in the CRD API.
  Props: {
    type: 'object',
    properties: { not: ref('Props'), title: { type: 'string' } },
  },
};

describe('resolveSchema', () => {
  it('inlines references, keeping the field’s own description over the type’s', () => {
    const deployment = resolveSchema(components['io.k8s.api.apps.v1.Deployment'], components);
    const spec = deployment.properties?.spec;
    expect(spec?.description).toBe('Desired behaviour.');
    expect(spec?.required).toEqual(['selector']);
    expect(spec?.properties?.selector?.properties?.matchLabels?.type).toBe('object');
    expect(spec?.properties?.containers?.items?.properties?.image?.type).toBe('string');
    expect((spec as Record<string, unknown>).allOf).toBeUndefined();
    // apiVersion, spec, replicas, selector, matchLabels, containers, name, image
    expect(countFields(deployment)).toBe(8);
  });

  it('stops a type that contains itself instead of recursing forever', () => {
    const props = resolveSchema(ref('Props'), components);
    const not = props.properties?.not;
    expect(not?.type).toBe('object');
    expect(not?.properties).toBeUndefined();
    expect(not?.['x-kubernetes-preserve-unknown-fields']).toBe(true);
  });
});

describe('findKindSchema', () => {
  it('finds a kind by group, version and kind, the core group included', () => {
    expect(findKindSchema(components, 'apps', 'v1', 'Deployment')?.description).toBe(
      'Deployment enables declarative updates.'
    );
    expect(findKindSchema(components, '', 'v1', 'Pod')).toBeDefined();
    expect(findKindSchema(components, 'apps', 'v1beta1', 'Deployment')).toBeUndefined();
  });
});
