/**
 * What a cloud provider is, to the Infrastructure page.
 *
 * To add one: write a file like hetzner.ts beside this one and list it in
 * index.ts. The page, the forms, their checks, the orders, editing and deleting
 * all work from what is written there. clouds.test.ts checks that it is complete.
 *
 * To add something a provider can make: add a `Resource` to its file. It names
 * the module in github.com/evocloud-dev/evocloud-tf-modules that makes it, the
 * questions to ask, and how the answers become the module's values.
 */

import type { Logo } from './logos';

/** Answers to a form, by field. */
export type Form = Record<string, any>;

export interface Choice {
  value: string;
  label: string;
  /** A word of explanation. */
  detail?: string;
}

/** What a check may look at besides the form itself. */
export interface Context {
  /** The same kind of thing on the same cloud, already ordered. */
  others: Form[];
  /** The form as it was, when changing something that exists. */
  before: Form | null;
}

type Problem = string | null;

interface FieldBase {
  key: string;
  label: string;
  /** Said under the field. A function when it depends on the answers. */
  hint?: string | ((form: Form) => string | null);
  optional?: boolean;
  /**
   * Can be changed after it is made. Left out for anything the cloud can only
   * change by deleting the thing and making a new one.
   */
  editable?: boolean;
  /** Asked only then. */
  when?: (form: Form) => boolean;
  problem?: (value: any, form: Form, context: Context) => Problem;
}

export interface TextField extends FieldBase {
  type: 'text';
  start?: string;
  placeholder?: string;
  /** Hidden while typing, and never shown again. */
  secret?: boolean;
}

export interface NumberField extends FieldBase {
  type: 'number';
  start: number;
  min: number;
  max: number;
  unit?: string;
}

export interface ChoiceField extends FieldBase {
  type: 'choice';
  choices: Choice[];
  start?: string;
  /**
   * The same choices as cards with a logo, each with its versions in a dropdown.
   * Only for operating systems: every other choice is a dropdown.
   */
  families?: Family[];
}

/** One product and its versions. */
export interface Family {
  name: string;
  logo: Logo;
  choices: Choice[];
}

export interface SwitchField extends FieldBase {
  type: 'switch';
  start?: boolean;
  /** What to know before switching it on. */
  warning?: string;
  /** It only changes what the form shows, so it is no part of the order. */
  isView?: boolean;
}

/**
 * Something else on the same cloud, picked from what was ordered here.
 *
 * The answer is `{ from, ...taken }`: the order it came from, or null when typed
 * in by hand, and the values taken from it.
 */
export interface RefField extends FieldBase {
  type: 'ref';
  /** The id of the `Resource` to pick from. */
  resource: string;
  take: {
    key: string;
    label: string;
    /** Where it is: an output of the module, or an answer in that order's form. */
    output?: string;
    answer?: string;
    placeholder?: string;
    problem?: (value: string) => Problem;
  }[];
  /** False for what nobody could type in. */
  byHand?: boolean;
}

/** Who may reach a server, and on which port. The answer is a `Rule[]`. */
export interface RulesField extends FieldBase {
  type: 'rules';
}

export interface Rule {
  port: string;
  protocol: 'tcp' | 'udp';
  /** An address range, `0.0.0.0/0` for everyone. */
  from: string;
}

/** One thing in a long list from outside. */
export interface LookupItem {
  id: string;
  label: string;
  detail: string;
  /** Who made it. */
  from: string;
  /** Its own page. */
  link?: string;
  /** What it can do, a word or two each. */
  can?: string[];
  /** What else to find it by. */
  words?: string[];
}

/** Picked by searching a list that is read when the question is shown. The answer is the item. */
export interface LookupField extends FieldBase {
  type: 'lookup';
  load: () => Promise<LookupItem[]>;
  placeholder: string;
  /** Said when the list cannot be read. */
  failed: string;
}

export type Field =
  | TextField
  | NumberField
  | ChoiceField
  | SwitchField
  | RefField
  | RulesField
  | LookupField;

/** Something the module hands back that is worth showing. */
export interface Result {
  label: string;
  output: string;
  /** Kept behind a button and never shown, because whoever has it gets in. */
  file?: string;
}

export interface Resource {
  /** Part of the order's name in the cluster, so short. */
  id: string;
  /** The card it is under, from kinds.ts. */
  kind: string;
  /** "Order a …" */
  name: string;
  /** The module's folder in the modules repository. */
  module: string;
  what?: string;
  nameHint?: string;
  /** For a name with rules of its own, beyond small letters, numbers and dashes. */
  nameProblem?: (name: string) => Problem;
  /** Besides the name and what it is for, which every form asks. */
  fields: Field[];
  values: (form: Form) => Record<string, unknown>;
  /** What to know before approving: what it costs, what it opens up. */
  beforeApproving: (form: Form) => string[];
  beforeDeleting: string;
  /** What was made from it carries on without it, so it can go first. */
  outlived?: boolean;
  results?: Result[];
}

export interface KeyField {
  /** Its name in the Secret. */
  key: string;
  label: string;
  hint?: string;
  placeholder?: string;
  /** Hidden while typing. */
  secret?: boolean;
  /** A whole file, to paste or pick. */
  file?: boolean;
  choices?: Choice[];
  problem: (value: string) => Problem;
}

/** Part of getting a key: a page to open there, and what to do on it. */
export interface Step {
  title: string;
  link?: { label: string; url: string };
  /** One thing to do each. `**Next**` is a word on their screen, as it is there. */
  lines: string[];
  /** What to type or search for there, to copy. Shown after the line ending in a colon. */
  copy?: string[];
}

/** The provider said no, and why, for people. */
export class KeyRefused extends Error {
  /** `step` is the one of `key.steps` that puts it right, counted from 1 as on screen. */
  constructor(message: string, readonly step: number) {
    super(message);
  }
}

export interface Provider {
  id: string;
  name: string;
  logo: Logo;
  /** Its folder in the modules repository, and the package made of that folder. */
  folder: string;
  prices: string;
  key: {
    /** What the provider calls it: "API token", "access key". */
    called: string;
    /** The Secret the modules' guide names. See `secretOf` for a second account. */
    secret: string;
    fields: KeyField[];
    /** How to get one, click by click. */
    steps: Step[];
    /** Worked out from what was filled in, and saved with it. */
    derive?: (values: Record<string, string>) => Record<string, string>;
    /**
     * Ask the provider whether the key works. Resolves with whose it is, where
     * the provider says; throws `KeyRefused` when it does not work, and anything
     * else when the provider could not be asked.
     */
    check: (values: Record<string, string>) => Promise<string | null>;
    /** How the program that does the work is given the key. */
    runner: (secret: string) => Record<string, unknown>;
  };
  resources: Resource[];
}
