/**
 * What a thing on the Middleware page is: a certificate, a name, a dashboard, a
 * connector. Those on the AI Plugins page, in src/ai, are the same.
 *
 * Each order is one object of its own in the cluster, which the program named in
 * `needs` acts on. To add one: write a file like dnsRecords.ts beside this one and
 * list it in index.ts, with the id its card has in selfCheckout/products.ts. The
 * form, the list, changing and deleting work from what is written there.
 */
import { Field, Form } from '../clouds/types';
import { Readiness } from '../k8s/conditions';
import { ServiceOrder } from '../k8s/serviceOrders';
import { Checked, FoundPrograms } from '../k8s/servicePrograms';
import { KubeObject } from '../services/types';

/** What else is on the cluster. */
export interface Around {
  /** Null until it is known. */
  programs: FoundPrograms | null;
  /** Ordered on PaaS Services. Null until it is known. */
  services: ServiceOrder[] | null;
}

export interface Asked {
  fields: Field[];
  /** Questions that depend on what was picked. They come last. */
  more?: (form: Form) => Field[];
  /** What to know before ordering, or before changing one. */
  notes: (form: Form) => string[];
}

export interface Middleware {
  /** The id of its card, and what marks an order of it. */
  id: string;
  /** One of them. */
  name: string;
  /** Left out for what the cluster can run by itself. */
  needs?: Checked;
  /** Where its own kind is in the cluster's API. */
  api: { group: string; base: string; plural: string };
  /** Put behind the name somebody gives it. */
  suffix?: string;
  /** How long a name may be. */
  longest: number;
  nameHint?: string;
  /** The questions, from what is on the cluster now. `order` is set when changing one. */
  ask: (around: Around, order?: MiddlewareOrder) => Promise<Asked>;
  /** Where it goes, if the form does not ask for that by itself. */
  namespaceOf?: (form: Form) => string;
  /** What is written, without the labels every order has. */
  object: (form: Form) => { apiVersion: string; kind: string; [part: string]: any };
  /**
   * What goes with it, and is deleted with it. When changing one, only what has to
   * be written over what is there. An entry of a Secret set to null is taken out.
   */
  along?: (form: Form, before?: Form) => KubeObject[];
  /** Write what is new in the form onto the object as it is by now. */
  change: (object: any, form: Form, before: Form) => void;
  /** The answers that would give this object, besides what every form asks. */
  read: (object: any) => Form;
  /** How it is doing, and what to tell it apart by in the list. */
  describe: (object: any, around: Around) => { detail: string; state: Readiness };
  /** Throws when it must not be written. */
  check?: (form: Form) => Promise<void>;
  /** What deleting the object leaves behind. */
  cleanUp?: (order: MiddlewareOrder) => Promise<void>;
  /** Why it does not work yet, where the object itself does not say. */
  whyNotYet?: (order: MiddlewareOrder) => Promise<string | null>;
  /** What deleting it does. */
  deleting: (order: MiddlewareOrder, around: Around) => string;
}

export interface MiddlewareOrder {
  key: string;
  kind: Middleware;
  name: string;
  namespace: string;
  detail: string;
  state: Readiness;
  created: string;
  purpose: string | null;
  orderedBy: string | null;
  isGoing: boolean;
  /** As it is on the cluster. */
  object: any;
}
