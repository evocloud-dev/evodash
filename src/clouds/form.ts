/** A form's answers: where they start, what is wrong with them, and how they read. */

import { EVERYONE, portsOf } from './shared';
import { Context, Field, Form, Provider, RefField, Resource, Rule } from './types';

/**
 * An order's name in the cluster. The controller names a pod after it with
 * "-tf-runner" behind, and a pod's name may be 63 long.
 */
export const orderName = (provider: Provider, resource: Resource, name: string) =>
  `${provider.id}-${resource.id}-${name}`;

export const longestName = (provider: Provider, resource: Resource) =>
  Math.min(40, 63 - '-tf-runner'.length - orderName(provider, resource, '').length);

/** Anything with questions: what a cloud makes, or a service in this cluster. */
type Asks = Pick<Resource, 'fields' | 'nameProblem'>;

export const visibleFields = (resource: Asks, form: Form): Field[] =>
  resource.fields.filter(field => !field.when || field.when(form));

function startOf(field: Field): unknown {
  switch (field.type) {
    case 'choice':
      return field.start ?? field.choices[0].value;
    case 'switch':
      return field.start ?? false;
    case 'ref':
      return null;
    case 'rules':
      return [{ port: '443', protocol: 'tcp', from: EVERYONE }];
    default:
      return field.start ?? '';
  }
}

export function blankForm(resource: Asks): Form {
  return {
    name: '',
    ...Object.fromEntries(resource.fields.map(field => [field.key, startOf(field)])),
    purpose: '',
  };
}

function refProblem(field: RefField, value: any): string | null {
  if (!value) {
    return field.byHand === false
      ? 'Pick one. If the list is empty, order it first.'
      : 'Pick one, or type it in.';
  }
  for (const taken of field.take) {
    const problem = taken.problem?.(String(value[taken.key] ?? ''));
    if (problem) {
      return field.take.length > 1 ? `${taken.label}: ${problem}` : problem;
    }
  }
  return null;
}

function problemOf(field: Field, form: Form, context: Context): string | null {
  const value = form[field.key];
  if (field.type === 'ref') {
    return refProblem(field, value) ?? field.problem?.(value, form, context) ?? null;
  }
  if (field.type === 'number') {
    const { min, max } = field;
    if (!/^\d+$/.test(String(value)) || Number(value) < min || Number(value) > max) {
      return `Use a whole number from ${min} to ${max}.`;
    }
  }
  if (field.type === 'text' && !String(value ?? '').trim()) {
    return field.optional ? null : 'This field is required.';
  }
  return field.problem?.(value, form, context) ?? null;
}

export type Problems = Record<string, string>;

/** What stands in the way of ordering, by field, in the order of the form. */
export const problemsOf = (
  provider: Provider,
  resource: Resource,
  form: Form,
  context: Context
): Problems => problemsIn(resource, longestName(provider, resource), form, context);

export function problemsIn(
  resource: Asks,
  longest: number,
  form: Form,
  context: Context
): Problems {
  const problems: Problems = {};
  if (!context.before) {
    const plain = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(form.name) && form.name.length > 1;
    const problem =
      !plain || form.name.length > longest
        ? `Use 2 to ${longest} small letters, numbers and dashes, starting and ending with a letter or number.`
        : context.others.some(other => other.name === form.name)
        ? 'You have one with this name already.'
        : resource.nameProblem?.(form.name);
    if (problem) {
      problems.name = problem;
    }
  }
  for (const field of visibleFields(resource, form)) {
    if (context.before && !field.editable) {
      continue;
    }
    const problem = problemOf(field, form, context);
    if (problem) {
      problems[field.key] = problem;
    }
  }
  return problems;
}

const whoOf = (rule: Rule) => (rule.from.trim() === EVERYONE ? 'everyone' : rule.from.trim());

function readable(field: Field, value: any): string {
  switch (field.type) {
    case 'choice':
      // Without a value it is only the invitation to pick one.
      return value ? field.choices.find(c => c.value === value)?.label ?? String(value) : '';
    case 'switch':
      return value ? 'Yes' : 'No';
    case 'number':
      return `${value}${field.unit ? ` ${field.unit}` : ''}`;
    case 'rules':
      return ((value ?? []) as Rule[])
        .filter(rule => portsOf(rule.port))
        .map(rule => `${rule.protocol.toUpperCase()} ${rule.port.trim()} from ${whoOf(rule)}`)
        .join(', ');
    case 'ref': {
      if (!value) {
        return '';
      }
      // The values as well as the name: the values are what is used.
      const taken = field.take
        .map(t => String(value[t.key] ?? ''))
        .filter(text => text && !text.startsWith('{') && text !== value.title);
      return value.title
        ? `${value.title}${taken.length ? ` (${taken.join(', ')})` : ''}`
        : taken.join(', ');
    }
    default:
      return field.secret ? (value ? 'Filled in' : '') : String(value ?? '').trim();
  }
}

/** The answers as label and value, for the summary and for whoever approves. */
export const factsOf = (resource: Asks, form: Form) =>
  visibleFields(resource, form)
    .map(field => ({ k: field.label, v: readable(field, form[field.key]) }))
    .filter(fact => fact.v);
