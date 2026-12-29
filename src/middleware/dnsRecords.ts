/**
 * Names for apps. external-dns reads the DNSEndpoint an order is, and tells the
 * DNS server it was set up with.
 *
 * By default only an admin may write one, so nobody takes a name like "login"
 * without being asked.
 */
import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/lib/k8s/crd';
import { Form } from '../clouds/types';
import { findNamespaces } from '../k8s/room';
import { Checked, FoundPrograms } from '../k8s/servicePrograms';
import {
  addressProblem,
  argumentsOf,
  isUnder,
  listed,
  namespaceField,
  PICK_ONE,
  picked,
} from './shared';
import { Middleware } from './types';

const ID = 'dns-records';
const BASE = '/apis/externaldns.k8s.io/v1alpha1';

export const DnsEndpoint = makeCustomResourceClass({
  apiInfo: [{ group: 'externaldns.k8s.io', version: 'v1alpha1' }],
  kind: 'DNSEndpoint',
  pluralName: 'dnsendpoints',
  singularName: 'dnsendpoint',
  isNamespaced: true,
});

const NEEDS: Checked = {
  id: ID,
  name: 'DNS Records',
  path: `${BASE}/dnsendpoints`,
  program: {
    name: 'external-dns',
    docs: 'https://kubernetes-sigs.github.io/external-dns/',
    image: /(^|\/)external-dns([:@]|$)/,
    serves: ({ arg }) => {
      const only = arg('namespace');
      return namespace => !only || namespace === only;
    },
    // For reference: no button installs it, because it has to be told which DNS
    // server to use and given a key for it.
    chart: {
      name: 'external-dns',
      namespace: 'external-dns',
      url: 'https://kubernetes-sigs.github.io/external-dns/',
      version: '1.*',
      values: {},
    },
  },
};

export interface DnsSetup {
  /** What keeps an order from working: nothing runs, or it does not look at orders. */
  obstacle: 'missing' | 'not-looking' | null;
  /** The domains it takes care of. Null when that is not limited, or not known. */
  zones: string[] | null;
  /** Names stay in DNS when their order is deleted. */
  keepsNames: boolean;
}

export function dnsSetup(found: FoundPrograms): DnsSetup {
  const { state, deployment } = found.programs[ID];
  const given = argumentsOf(deployment);
  const all = (name: string) =>
    given.filter(arg => arg.startsWith(`--${name}=`)).map(arg => arg.slice(name.length + 3));
  const zones = all('domain-filter')
    .map(zone => zone.replace(/^\./, ''))
    .filter(Boolean);
  return {
    // Without its Deployment there is no telling, which is so for who is no admin.
    obstacle:
      state === 'missing'
        ? 'missing'
        : deployment && !all('source').includes('crd')
        ? 'not-looking'
        : null,
    zones: zones.length ? zones : null,
    keepsNames: ['upsert-only', 'create-only'].includes(all('policy')[0]),
  };
}

/* ---------------------------------------------------- what is there already */

interface Place {
  /** An IP address or a name. */
  at: string;
  label: string;
}

const HOSTNAME = 'external-dns.alpha.kubernetes.io/hostname';

/** Where a name can lead, and the names that are in use, each with what uses it. */
export async function dnsRoom(): Promise<{ places: Place[]; used: Record<string, string> }> {
  const [gateways, services, routes, ingresses, records] = await Promise.all(
    [
      '/apis/gateway.networking.k8s.io/v1/gateways',
      '/api/v1/services',
      '/apis/gateway.networking.k8s.io/v1/httproutes',
      '/apis/networking.k8s.io/v1/ingresses',
      `${BASE}/dnsendpoints`,
    ].map(listed)
  );
  const places = [
    ...(gateways ?? []).flatMap(({ metadata, status }) =>
      (status?.addresses ?? []).map((a: any) => ({ at: a.value, what: 'Gateway', metadata }))
    ),
    ...(services ?? [])
      .filter(({ spec }) => spec.type === 'LoadBalancer')
      .flatMap(({ metadata, status }) =>
        (status?.loadBalancer?.ingress ?? []).map((i: any) => ({
          at: i.ip ?? i.hostname,
          what: 'Service',
          metadata,
        }))
      ),
  ].filter(({ at }) => at);

  const used: Record<string, string> = {};
  const use = (what: string, { metadata }: any, names: (string | undefined)[] = []) =>
    names.forEach(name => {
      if (name) {
        used[name.toLowerCase()] ??= `${what} ${metadata.namespace}/${metadata.name}`;
      }
    });
  records?.forEach(r =>
    use(
      'DNS record',
      r,
      r.spec?.endpoints?.map((e: any) => e.dnsName)
    )
  );
  routes?.forEach(r => use('HTTPRoute', r, r.spec?.hostnames));
  ingresses?.forEach(i =>
    use(
      'Ingress',
      i,
      i.spec?.rules?.map((rule: any) => rule.host)
    )
  );
  services?.forEach(s => use('Service', s, s.metadata.annotations?.[HOSTNAME]?.split(/\s*,\s*/)));

  return {
    // A Gateway and the Service behind it have the same address: once is enough.
    places: places
      .filter((place, i) => places.findIndex(({ at }) => at === place.at) === i)
      .map(({ at, what, metadata }) => ({
        at,
        label: `${metadata.name}, ${what} in ${metadata.namespace} (${at})`,
      })),
    used,
  };
}

/* ------------------------------------------------------------------ the form */

/** The answer for an address typed in by hand. */
const OTHER = 'other';

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const V6 = /^(?=.*:.*:)[0-9a-f:]+(\.\d+){0,3}$/i;

const plain = (value: unknown) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

const targetOf = ({ target, other }: Form) => plain(target === OTHER ? other : target);

const typeOf = (target: string) => (V4.test(target) ? 'A' : V6.test(target) ? 'AAAA' : 'CNAME');

const endpointOf = (form: Form) => ({
  dnsName: plain(form.address),
  recordType: typeOf(targetOf(form)),
  targets: [targetOf(form)],
});

export const DNS_RECORDS: Middleware = {
  id: ID,
  name: 'DNS record',
  needs: NEEDS,
  api: { group: 'externaldns.k8s.io', base: BASE, plural: 'dnsendpoints' },
  longest: 50,
  nameHint: 'What this order is called here, not the address.',

  ask: async ({ programs }, order) => {
    const [{ places, used }, namespaces] = await Promise.all([dnsRoom(), findNamespaces()]);
    const zones = programs && dnsSetup(programs).zones;
    const serves = programs?.programs[ID].serves ?? (() => true);
    const own = order && plain(order.object.spec.endpoints?.[0]?.dnsName);
    return {
      fields: [
        {
          type: 'text',
          key: 'address',
          label: 'Address',
          placeholder: zones ? `shop.${zones[0]}` : 'shop.company.com',
          editable: true,
          hint: zones
            ? `What people type to open your app. Has to end in ${zones.join(' or ')}.`
            : 'What people type to open your app.',
          problem: value => {
            const address = plain(value);
            const user = address === own ? null : used[address];
            return (
              addressProblem(address) ??
              (zones && !isUnder(address, zones)
                ? `external-dns only takes care of ${zones.join(' and ')} on this cluster.`
                : user
                ? `This one is taken by the ${user}.`
                : null)
            );
          },
        },
        {
          type: 'choice',
          key: 'target',
          label: 'Leads to',
          editable: true,
          hint: 'What brings visitors to your app, usually a Gateway.',
          choices: [
            ...(places.length ? [PICK_ONE] : []),
            ...places.map(({ at, label }) => ({ value: at, label })),
            { value: OTHER, label: 'Somewhere else' },
          ],
          start: places.length === 1 ? places[0].at : places.length ? '' : OTHER,
          problem: picked,
        },
        {
          type: 'text',
          key: 'other',
          label: 'IP address or name it leads to',
          placeholder: '10.0.0.5',
          editable: true,
          start: '',
          when: form => form.target === OTHER,
          problem: (value, form) => {
            const target = plain(value);
            if (V4.test(target) || V6.test(target)) {
              return null;
            }
            if (target === plain(form.address)) {
              return 'It cannot lead to itself.';
            }
            return addressProblem(target) || target.startsWith('*.')
              ? 'Use an IP address, such as 10.0.0.5, or a full name.'
              : null;
          },
        },
        namespaceField(
          namespaces && namespaces.filter(serves),
          'The one your app is in. It decides who may change this later.'
        ),
      ],
      notes: () =>
        order
          ? ['Computers remember the old one for a while, so it can take a few minutes.']
          : [
              'An app with an HTTPRoute or Ingress often gets its name by itself, without this.',
              'A name that is in DNS already, and was not made from this cluster, is left as it is.',
              'It opens with https only if there is a certificate for the same address.',
            ],
    };
  },

  object: form => ({
    apiVersion: 'externaldns.k8s.io/v1alpha1',
    kind: 'DNSEndpoint',
    spec: { endpoints: [endpointOf(form)] },
  }),
  change: ({ spec }, form) => {
    const [first, ...rest] = spec.endpoints ?? [];
    spec.endpoints = [{ ...first, ...endpointOf(form) }, ...rest];
  },
  read: ({ spec }) => {
    const { dnsName = '', targets = [] } = spec.endpoints?.[0] ?? {};
    return { address: dnsName, target: OTHER, other: targets[0] ?? '' };
  },
  describe: ({ metadata, spec, status }) => ({
    detail: spec.endpoints?.[0]?.dnsName ?? '—',
    state:
      status?.observedGeneration === metadata.generation && metadata.generation !== undefined
        ? {
            state: 'ready',
            label: 'Sent to DNS',
            message: 'external-dns has it and passes it on to the DNS server.',
          }
        : {
            state: 'reconciling',
            label: 'Waiting',
            message: 'external-dns looks for new names about once a minute.',
          },
  }),
  deleting: ({ detail }, { programs }) =>
    programs && dnsSetup(programs).keepsNames
      ? `Only the order is deleted. external-dns is set up to keep names here, so an admin has to take ${detail} out of the DNS server.`
      : `${detail} stops leading to your app. Nothing else is deleted.`,
};
