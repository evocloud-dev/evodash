/**
 * What a service is, to the PaaS Services page.
 *
 * A service runs inside this cluster. Its own program (an "operator") makes it
 * from a few objects, so ordering one is writing those objects.
 *
 * To add one: write a file like postgresql.ts beside this one and list it in
 * index.ts, with the id its card has in selfCheckout/products.ts. The form, the
 * order, changing, deleting and installing its program work from what is written
 * there. services.test.ts checks that it is complete.
 */
import { Field, Form } from '../clouds/types';
import { DatabaseKind } from '../k8s/databases';

export interface KubeObject {
  apiVersion: string;
  kind: string;
  metadata: Record<string, any>;
  [part: string]: any;
}

/** What a program's Deployment says about itself, for finding out where it looks. */
export interface Installed {
  /** The namespace it runs in. */
  own: string;
  /** A setting of its container. Undefined when it is not set. */
  env: (name: string) => string | undefined;
  /** An argument it was started with: `--name=value`. */
  arg: (name: string) => string | undefined;
  /** The ConfigMaps it was given. */
  configs: Record<string, string>[];
}

/** The program that makes a service and looks after it. */
export interface ServiceProgram {
  name: string;
  docs: string;
  /** Its image. The registry before the name differs. */
  image: RegExp;
  /**
   * Whether it looks after a namespace. An order anywhere else would wait for
   * ever, without an error.
   */
  serves: (at: Installed) => (namespace: string) => boolean;
  /** It cannot run without cert-manager, which is then installed along with it. */
  needsCertManager?: boolean;
  /** Another service's program that comes with it. */
  brings?: {
    /** The id of that service. */
    service: string;
    /** What to set where that one already runs, in the namespace given. */
    unlessIn: (namespace: string) => Record<string, unknown>;
  };
  /** Charts that have to be there before it. */
  first?: Chart[];
  /** How EvoCloud installs it: the same chart and version. */
  chart: Chart;
}

export interface Chart {
  /** What the release is called, and the chart unless `chart` says otherwise. */
  name: string;
  chart?: string;
  namespace: string;
  /** An `oci://` address, or that of a Helm repository. */
  url: string;
  version: string;
  /** The version for Helm by hand, where the tags are such that it finds none itself. */
  tag?: string;
  /** Those that let it look after every namespace, and what EvoCloud sets. */
  values: Record<string, unknown>;
}

/** A setting for the app that uses the service. */
export interface AppSetting {
  name: string;
  /** The entry in the login Secret, or else the value itself. */
  key?: string;
  /** May use a setting listed before it: `$(NAME)`. */
  value?: string;
}

export interface Service {
  /** The id of its card. */
  id: string;
  name: string;
  /** How k8s/databases.ts knows it. */
  engine: DatabaseKind;
  program: ServiceProgram;
  /** Besides the name, the namespace and the kind of disk, which every form asks. */
  fields: Field[];
  /**
   * What an order writes, in this order. A Secret is given a password when it is
   * written, so none is in here.
   */
  objects: (form: Form) => KubeObject[];
  /** The kind of the one that owns the others: deleting it deletes them all. */
  main: string;
  /**
   * Write what can be changed later. `form` holds only what is new, so whatever
   * was set elsewhere stays.
   */
  set: (object: KubeObject, form: Form) => void;
  /** What `set` wrote, as it is on the cluster now. */
  read: (objects: KubeObject[]) => Form;
  /** Memory and disk of all of it, in GB. */
  needs: (form: Form) => { memory: number; disk: number };
  /** What to know before ordering, besides that. */
  beforeOrdering: (form: Form) => string[];
  /** Finds its pods. */
  pods: (name: string) => string;
  /** The Secret with the login. */
  login: (name: string) => string;
  /** What an app needs to connect. */
  settings: (name: string, namespace: string) => AppSetting[];
}
