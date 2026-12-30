/** A form's answers: where they start, what is wrong with them, and how they read. */

import { EVERYONE, portsOf } from './shared';
import { Context, Field, Form, LookupItem, Provider, RefField, Resource, Rule } from './types';

/**
 * The Secret with the key of an account. A cloud can have several; the first is
 * '', and its Secret has the name the modules' guide gives, as it had before
 * there could be more.
 */
export const secretOf = (provider: Provider, account: string) =>
  account ? `${provider.key.secret}-${account}` : provider.key.secret;

/** The account whose key is in this Secret. Null when it is not one of this cloud. */
export function accountIn(provider: Provider, secret: string): string | null {
  const first = provider.key.secret;
  if (secret === first) {
    return '';
  }
  return secret.startsWith(`${first}-`) ? secret.slice(first.length + 1) : null;
}

/** Part of the name of every order on the account, so short. */
const LONGEST_ACCOUNT = 12;

/** What to call an account in the cluster, after the name somebody gave it. */
export function accountId(name: string, taken: string[]): string {
  const plain =
    name
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, LONGEST_ACCOUNT)
      .replace(/^-|-$/g, '') || 'account';
  let id = plain;
  for (let n = 2; taken.includes(id); n++) {
    id = `${plain.slice(0, LONGEST_ACCOUNT - `-${n}`.length)}-${n}`.replace('--', '-');
  }
  return id;
}

/**
 * An order's name in the cluster. The controller names a pod after it with
 * "-tf-runner" behind, and a pod's name may be 63 long. The account is part of
 * it, so that two accounts can both have a "web".
 */
export const orderName = (provider: Provider, resource: Resource, name: string, account = '') =>
  `${provider.id}-${resource.id}-${account && `${account}--`}${name}`;

export const longestName = (provider: Provider, resource: Resource, account = '') =>
  Math.min(40, 63 - '-tf-runner'.length - orderName(provider, resource, '', account).length);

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
    case 'lookup':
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
  if (field.type === 'lookup' && !value) {
    return 'Pick one.';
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

/** Those with every word somebody typed, the ones called that first. */
export function matching<T extends LookupItem>(items: T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const inName = (item: T) => words.every(word => item.label.toLowerCase().includes(word));
  const found = items.filter(item => {
    const all = [item.label, item.detail, item.from, ...(item.words ?? [])].join(' ').toLowerCase();
    return words.every(word => all.includes(word));
  });
  return [...found.filter(inName), ...found.filter(item => !inName(item))];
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
      return field.isView ? '' : value ? 'Yes' : 'No';
    case 'lookup':
      return value?.label ?? '';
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
