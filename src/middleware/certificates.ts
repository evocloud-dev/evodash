/**
 * Certificates, and the issuers that sign them.
 *
 * cert-manager makes and renews them. An order is one Certificate, and what it
 * makes is a Secret for the app's Gateway or Ingress. Only issuers for the whole
 * cluster are offered, which is what EvoCloud sets up.
 *
 * That Secret holds a private key, so nothing here ever reads more of it than
 * its name and labels.
 */
import { remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/lib/k8s/crd';
import { Form } from '../clouds/types';
import { apply } from '../k8s/cloudSetup';
import { conditionsOf, findCondition, Readiness } from '../k8s/conditions';
import { findNamespaces } from '../k8s/room';
import { CERT_MANAGER, CERTIFICATES as PATH, Checked } from '../k8s/servicePrograms';
import { addressProblem, isUnder, listed, namespaceField, PICK_ONE, picked } from './shared';
import { Middleware } from './types';

const API = '/apis/cert-manager.io/v1';
const ID = 'certificates';

/** EvoCloud's own issuer, kubeapp-essentials in evocloud-paas. */
const USUAL_ISSUER = 'evoidp-issuer';

export const Certificate = makeCustomResourceClass({
  apiInfo: [{ group: 'cert-manager.io', version: 'v1' }],
  kind: 'Certificate',
  pluralName: 'certificates',
  singularName: 'certificate',
  isNamespaced: true,
});

/** What has to run before a certificate can be ordered. */
const NEEDS: Checked = {
  id: ID,
  name: 'Certificates',
  path: PATH,
  program: {
    name: 'cert-manager',
    docs: 'https://cert-manager.io/docs/',
    image: /(^|\/)cert-manager-controller([:@]|$)/,
    serves: () => () => true,
    chart: CERT_MANAGER,
  },
};

/* ---------------------------------------------------------------- issuers */

export interface Issuer {
  name: string;
  isReady: boolean;
  /** Why not. */
  message?: string;
  /**
   * Who trusts what it signs: everybody, computers set up for the organisation,
   * or nobody until the cluster's own root certificate is added to a computer.
   */
  trust: 'public' | 'organisation' | 'cluster';
  /** The domains it can sign for. Null when that is not limited, or not known. */
  zones: string[] | null;
  /** It can sign for `*.company.com`. */
  hasWildcards: boolean;
}

function issuerOf({ metadata, spec, ...rest }: any): Issuer {
  const ready = findCondition(rest, 'Ready');
  const solvers: any[] = spec.acme?.solvers ?? [];
  const isLimited = solvers.length > 0 && solvers.every(s => s.selector?.dnsZones?.length);
  const server: string = spec.acme?.server ?? '';
  return {
    name: metadata.name,
    isReady: ready?.status === 'True',
    message: ready?.message,
    trust: spec.ca
      ? 'cluster'
      : /\/\/acme-v02\.api\.letsencrypt\.org\//.test(server)
      ? 'public'
      : 'organisation',
    zones: isLimited ? solvers.flatMap(s => s.selector.dnsZones) : null,
    hasWildcards: !spec.acme || solvers.some(s => s.dns01),
  };
}

/**
 * Those that can sign for an app, or null where the user may not look, which is
 * so for most who are not an admin. One that only signs with a certificate's own
 * key is for setting up others.
 */
export const findIssuers = (): Promise<Issuer[] | null> =>
  request(`${API}/clusterissuers`).then(
    list => (list?.items ?? []).filter((i: any) => !i.spec.selfSigned).map(issuerOf),
    () => null
  );

/** The issuer `setUpOwnIssuer` makes. */
export const OWN = 'evocloud-ca';
const OWN_START = 'evocloud-self-signed';

/**
 * An issuer of the cluster's own, for one that has none: a root certificate that
 * signs itself, and the issuer that signs with it. `namespace` is where
 * cert-manager runs, the only one it takes a root certificate from.
 */
export function ownIssuer(namespace: string): { path: string; object: object }[] {
  const issuer = (name: string, spec: object) => ({
    path: `${API}/clusterissuers/${name}`,
    object: {
      apiVersion: 'cert-manager.io/v1',
      kind: 'ClusterIssuer',
      metadata: { name },
      spec,
    },
  });
  return [
    issuer(OWN_START, { selfSigned: {} }),
    {
      path: `${API}/namespaces/${namespace}/certificates/${OWN}`,
      object: {
        apiVersion: 'cert-manager.io/v1',
        kind: 'Certificate',
        metadata: { name: OWN, namespace },
        spec: {
          isCA: true,
          commonName: 'EvoCloud cluster CA',
          secretName: OWN,
          duration: '87600h',
          // Computers are set up to trust this one, so its key has to stay.
          privateKey: { algorithm: 'ECDSA', size: 256, rotationPolicy: 'Never' },
          issuerRef: { group: 'cert-manager.io', kind: 'ClusterIssuer', name: OWN_START },
        },
      },
    },
    issuer(OWN, { ca: { secretName: OWN } }),
  ];
}

/** Safe to do again after it stopped halfway. */
export async function setUpOwnIssuer(namespace: string): Promise<void> {
  for (const { path, object } of ownIssuer(namespace)) {
    await apply(path, object);
  }
}

/* ------------------------------------------------------------------ the form */

export const addressesOf = (text: string): string[] => [
  ...new Set(
    String(text ?? '')
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean)
  ),
];

function problemFor(address: string, issuer?: Issuer): string | null {
  const problem = addressProblem(address);
  if (problem || !issuer) {
    return problem;
  }
  if (issuer.zones && !isUnder(address, issuer.zones)) {
    return `${issuer.name} only signs for addresses under ${issuer.zones.join(' or ')}.`;
  }
  return !issuer.hasWildcards && address.startsWith('*.')
    ? `${issuer.name} cannot sign for addresses with a *. Name each one.`
    : null;
}

const TRUST: Record<Issuer['trust'], string> = {
  public: 'Every browser trusts it.',
  organisation: 'Browsers trust it on computers that are set up for your organisation.',
  cluster: 'Browsers show a warning until a computer is set up to trust this cluster.',
};

const ask: Middleware['ask'] = async (around, order) => {
  const [namespaces, issuers] = await Promise.all([findNamespaces(), findIssuers()]);
  const issuerIn = (form: Form) => issuers?.find(i => i.name === form.issuer);
  const ready = issuers?.filter(i => i.isReady) ?? [];
  const start = ready.find(i => i.name === USUAL_ISSUER) ?? (ready.length === 1 ? ready[0] : null);
  return {
    fields: [
      {
        type: 'text',
        key: 'addresses',
        label: 'Address',
        placeholder: 'shop.company.com',
        editable: true,
        hint: form => {
          const zones = issuerIn(form)?.zones;
          return `${
            zones ? `Has to end in ${zones.join(' or ')}. ` : ''
          }More than one? Put a comma between them.`;
        },
        problem: (value, form) => {
          const addresses = addressesOf(value);
          return addresses.length
            ? addresses.map(a => problemFor(a, issuerIn(form))).find(Boolean) ?? null
            : 'This field is required.';
        },
      },
      namespaceField(namespaces, 'The one with the Gateway or Ingress that will use it.'),
      issuers
        ? {
            type: 'choice',
            key: 'issuer',
            label: 'Signed by',
            editable: true,
            start: start?.name ?? '',
            choices: [
              ...(start ? [] : [PICK_ONE]),
              ...issuers.map(({ name, isReady }) => ({
                value: name,
                label: isReady ? name : `${name} (not working)`,
              })),
            ],
            problem: (value, form) => {
              const issuer = issuerIn(form);
              if (!value || !issuer) {
                return value
                  ? `${value} is not on this cluster any more. Pick another one.`
                  : picked(value);
              }
              return issuer.isReady
                ? null
                : `This one is not working${issuer.message ? `: ${issuer.message}` : '.'}`;
            },
          }
        : {
            type: 'text',
            key: 'issuer',
            label: 'Signed by',
            editable: true,
            start: USUAL_ISSUER,
            hint: 'The ClusterIssuer to use. You may not see which there are, so ask an admin if this one is not right.',
          },
    ],
    notes: form => {
      const issuer = issuerIn(form);
      return [
        ...(issuer ? [TRUST[issuer.trust]] : []),
        ...(order
          ? ['The one there is stays in use until the new one is made.']
          : [
              'It is renewed by itself, long before it runs out.',
              'It does not make the address itself. That has to lead to your app already.',
            ]),
      ];
    },
  };
};

/* --------------------------------------------------------------- the Secret */

const secretOf = (name: string) => `${name}-tls`;

const secretPath = (namespace: string, name: string) =>
  `/api/v1/namespaces/${namespace}/secrets/${name}`;

/** A Secret without what is in it, or null when there is none. */
const secretLabels = (namespace: string, name: string): Promise<any | null> =>
  request(secretPath(namespace, name), {
    headers: { Accept: 'application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1' },
  }).then(
    found => found.metadata,
    err => {
      if (err?.status === 404) {
        return null;
      }
      throw err;
    }
  );

/** cert-manager writes over a Secret that has the name already, so that is looked at first. */
async function check({ name, namespace }: Form): Promise<void> {
  const secret = secretOf(name);
  let taken: any;
  try {
    taken = await secretLabels(namespace, secret);
  } catch (err: any) {
    if (err?.status !== 403) {
      throw err;
    }
    throw new Error(
      `You may not look at Secrets in ${namespace}, so this cannot check that none is written over. Ask an admin of this cluster.`
    );
  }
  if (taken) {
    throw new Error(
      `There is a Secret called “${secret}” in ${namespace} already, which this would write over. Pick another name.`
    );
  }
}

/** cert-manager leaves the Secret behind. Deleted only if it is this certificate's. */
const cleanUp: Middleware['cleanUp'] = async ({ name, namespace, object }) => {
  const secret = object.spec.secretName;
  try {
    const found = await secretLabels(namespace, secret);
    if (found?.annotations?.['cert-manager.io/certificate-name'] === name) {
      await remove(secretPath(namespace, secret));
    }
  } catch (err: any) {
    if (err?.status !== 404) {
      throw new Error(
        `The certificate is deleted, but its Secret “${secret}” is still in ${namespace}: ${
          err?.message || err
        }`
      );
    }
  }
};

/* ------------------------------------------------------------ how it is doing */

export function certificateState(json: any, now = Date.now()): Readiness {
  const { notAfter, lastFailureTime } = json.status ?? {};
  const ready = findCondition(json, 'Ready');
  const issuing = findCondition(json, 'Issuing');
  if (notAfter && Date.parse(notAfter) < now) {
    return { state: 'failed', label: 'Expired', message: issuing?.message ?? ready?.message };
  }
  if (lastFailureTime && issuing?.status === 'False') {
    const label = ready?.status === 'True' ? 'Not renewed' : 'Failed';
    return { state: 'failed', label, message: issuing.message };
  }
  return ready?.status === 'True'
    ? { state: 'ready', label: 'Ready', message: ready.message }
    : { state: 'reconciling', label: 'Provisioning', message: ready?.message };
}

/** The certificate only says that it is being made. The reason is on what was made to get it. */
const whyNotYet: Middleware['whyNotYet'] = async ({ name, namespace, object }) => {
  const [requests, challenges] = await Promise.all([
    listed(`${API}/namespaces/${namespace}/certificaterequests`),
    listed(`/apis/acme.cert-manager.io/v1/namespaces/${namespace}/challenges`),
  ]);
  const names = (object.spec.dnsNames ?? []).map((address: string) => address.replace(/^\*\./, ''));
  const challenge = challenges?.find(c => names.includes(c.spec?.dnsName) && c.status?.reason);
  if (challenge) {
    return challenge.status.reason;
  }
  const [latest] = (requests ?? [])
    .filter(r => r.metadata.annotations?.['cert-manager.io/certificate-name'] === name)
    .sort((a, b) => b.metadata.creationTimestamp.localeCompare(a.metadata.creationTimestamp));
  return conditionsOf(latest).find(c => c.type === 'Ready' && c.status !== 'True')?.message ?? null;
};

const refTo = (name: string) => ({ group: 'cert-manager.io', kind: 'ClusterIssuer', name });

export const CERTIFICATES: Middleware = {
  id: ID,
  name: 'Certificate',
  needs: NEEDS,
  api: { group: 'cert-manager.io', base: API, plural: 'certificates' },
  // Leaves room for what cert-manager puts behind it.
  longest: 40,
  ask,
  object: form => ({
    apiVersion: 'cert-manager.io/v1',
    kind: 'Certificate',
    spec: {
      secretName: secretOf(form.name),
      dnsNames: addressesOf(form.addresses),
      issuerRef: refTo(form.issuer),
    },
  }),
  change: ({ spec }, form, before) => {
    if (form.addresses !== before.addresses) {
      spec.dnsNames = addressesOf(form.addresses);
    }
    if (form.issuer !== before.issuer) {
      spec.issuerRef = refTo(form.issuer);
    }
  },
  read: ({ spec }) => ({
    addresses: (spec.dnsNames ?? []).join(', '),
    issuer: spec.issuerRef.name,
  }),
  describe: object => {
    const [first = '—', ...more] = object.spec.dnsNames ?? [];
    return {
      detail: more.length ? `${first} +${more.length}` : first,
      state: certificateState(object),
    };
  },
  check,
  cleanUp,
  whyNotYet,
  deleting: ({ object }) =>
    `Its Secret ${object.spec.secretName} is deleted with it. Any address that uses it stops opening with https.`,
};
