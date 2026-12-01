import { describe, expect, it } from 'vitest';
import { jsonSchemaFileName, toJsonSchema, yamlModeline } from './jsonSchema';

describe('toJsonSchema', () => {
  const schema = toJsonSchema(
    {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          required: ['replicas'],
          properties: {
            replicas: { type: 'integer', format: 'int32' },
            maxSurge: { 'x-kubernetes-int-or-string': true, type: 'string' } as any,
            note: { type: 'string', nullable: true },
            values: { type: 'object', 'x-kubernetes-preserve-unknown-fields': true },
            labels: { type: 'object', additionalProperties: { type: 'string' } },
            choice: {
              type: 'object',
              properties: { a: { type: 'string' }, b: { type: 'string' } },
              oneOf: [
                { required: ['a'] },
                { required: ['b'], properties: { b: { type: 'string' } } },
              ],
            } as any,
          },
        },
      },
    },
    'Widget',
    'example.com/v1'
  ) as any;

  it('pins apiVersion and kind and requires them', () => {
    expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    expect(schema.properties.apiVersion.enum).toEqual(['example.com/v1']);
    expect(schema.properties.kind.enum).toEqual(['Widget']);
    expect(schema.required).toEqual(['apiVersion', 'kind']);
    expect(schema.properties.metadata).toEqual({ type: 'object' });
  });

  it('rejects unknown fields on objects that list theirs', () => {
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.spec.additionalProperties).toBe(false);
  });

  it('leaves free-form and map objects open', () => {
    expect(schema.properties.spec.properties.values.additionalProperties).toBeUndefined();
    expect(schema.properties.spec.properties.labels.additionalProperties).toEqual({
      type: 'string',
    });
  });

  it('translates the Kubernetes-only parts into JSON Schema', () => {
    const spec = schema.properties.spec.properties;
    expect(spec.maxSurge).toEqual({ anyOf: [{ type: 'integer' }, { type: 'string' }] });
    expect(spec.note.type).toEqual(['string', 'null']);
    expect(spec.values['x-kubernetes-preserve-unknown-fields']).toBeUndefined();
  });

  it('does not close off the branches of a oneOf', () => {
    const choice = schema.properties.spec.properties.choice;
    expect(choice.additionalProperties).toBe(false);
    expect(choice.oneOf[1].additionalProperties).toBeUndefined();
  });
});

describe('file name and modeline', () => {
  it('names the file after the kind, group and version', () => {
    expect(jsonSchemaFileName('Deployment', 'apps', 'v1')).toBe('deployment-apps-v1.json');
    expect(jsonSchemaFileName('Pod', '', 'v1')).toBe('pod-core-v1.json');
    expect(yamlModeline('pod-core-v1.json')).toBe(
      '# yaml-language-server: $schema=./pod-core-v1.json'
    );
  });
});
