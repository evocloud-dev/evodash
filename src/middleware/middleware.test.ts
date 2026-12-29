import { post, put, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankForm, problemsIn } from '../clouds/form';
import { Form } from '../clouds/types';
import { serviceObjects } from '../k8s/serviceOrders';
import { installOf } from '../k8s/servicePrograms';
import { GROUPS } from '../pages/selfCheckout/products';
import { SERVICES } from '../services';
import { MIDDLEWARE } from '.';
import { DAPR_CONNECTORS, LINKED } from './daprConnectors';
import { podsOf, uidOf } from './dashboard';
import { DNS_RECORDS, dnsSetup } from './dnsRecords';
import { appsIn, dashboardPath, findGrafana, GRAFANA_DASHBOARDS } from './grafanaDashboards';
import { changeOrder, formOf, keyOf, objectOf, ordersOf, placeOrder } from './orders';
import { Around, Middleware } from './types';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  request: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

const refuse = (status: number) => Promise.reject(Object.assign(new Error('no'), { status }));

/** What the cluster has, by the end of the path. Anything else is not there. */
const cluster = (has: Record<string, any[]>) =>
  vi.mocked(request).mockImplementation(async (path: string) => {
    const found = Object.keys(has).find(end => path.endsWith(end));
    return found ? { items: has[found] } : refuse(404);
  });

const running = (deployment: any) => ({
  state: 'running' as const,
  serves: () => true,
  namespace: deployment?.metadata.namespace,
  deployment,
});
const around = (programs: Record<string, any>, services: any[] | null = []): Around => ({
  programs: { programs, flux: 'running', hasCertManager: true } as any,
  services,
});

const problems = async (kind: Middleware, here: Around, answers: Form) =>
  problemsIn(
    await kind.ask(here),
    kind.longest,
    { name: 'shop', ...answers },
    {
      others: [],
      before: null,
    }
  );

const onCluster = (kind: Middleware, form: Form, extra: any = {}) => {
  const object: any = objectOf(kind, form, 'admin');
  return {
    ...object,
    ...extra,
    metadata: { ...object.metadata, generation: 1, creationTimestamp: '2026-12-28T10:00:00Z' },
  };
};

beforeEach(() => {
  vi.resetAllMocks();
});

it('has a card for each, by the same id', () => {
  const cards = GROUPS.find(g => g.id === 'middleware')!.sections.flatMap(s => s.products);
  expect(cards.map(c => c.id).sort()).toEqual(MIDDLEWARE.map(m => m.id).sort());
});

describe('DNS records', () => {
  const dns = (...args: string[]) =>
    running({
      metadata: { namespace: 'dns' },
      spec: { template: { spec: { containers: [{ args }] } } },
    });
  const here = around({ 'dns-records': dns('--source=crd', '--domain-filter=corp.lan') });
  const form = (answers: Form = {}) => ({
    name: 'shop',
    namespace: 'web',
    address: 'shop.corp.lan',
    target: '10.0.0.5',
    other: '',
    purpose: '',
    ...answers,
  });

  it('tells what external-dns was set up to do', () => {
    const setup = (...args: string[]) =>
      dnsSetup(around({ 'dns-records': dns(...args) }).programs!);
    expect(setup('--source=service').obstacle).toBe('not-looking');
    expect(setup('--source=service', '--source=crd', '--domain-filter=.corp.lan')).toEqual({
      obstacle: null,
      zones: ['corp.lan'],
      keepsNames: false,
    });
    expect(setup('--source=crd', '--policy=upsert-only').keepsNames).toBe(true);
    const missing = { 'dns-records': { state: 'missing', serves: () => true } };
    expect(dnsSetup(around(missing).programs!).obstacle).toBe('missing');
    // Somebody who may not look at Deployments can still order.
    const unknown = { 'dns-records': { state: 'unknown', serves: () => true } };
    expect(dnsSetup(around(unknown).programs!).obstacle).toBeNull();
  });

  it.each([
    ['10.0.0.5', 'A'],
    ['fd00::5', 'AAAA'],
    ['gateway.corp.lan', 'CNAME'],
  ])('leads to %s with a %s', (other, recordType) => {
    const object: any = objectOf(DNS_RECORDS, form({ target: 'other', other }), null);
    expect(object.spec.endpoints).toEqual([
      { dnsName: 'shop.corp.lan', recordType, targets: [other] },
    ]);
  });

  it('refuses a name somebody uses, whatever uses it', async () => {
    const at = (name: string, rest: any) => ({ metadata: { name, namespace: 'x' }, ...rest });
    cluster({
      '/httproutes': [at('login', { spec: { hostnames: ['login.corp.lan'] } })],
      '/ingresses': [at('mail', { spec: { rules: [{ host: 'Mail.corp.lan' }] } })],
      '/dnsendpoints': [at('wiki', { spec: { endpoints: [{ dnsName: 'wiki.corp.lan' }] } })],
      '/services': [
        {
          metadata: {
            name: 'files',
            namespace: 'x',
            annotations: { 'external-dns.alpha.kubernetes.io/hostname': 'a.corp.lan, b.corp.lan' },
          },
          spec: { type: 'ClusterIP' },
        },
      ],
      '/namespaces': [{ metadata: { name: 'web' } }],
    });
    for (const name of ['login', 'mail', 'wiki', 'b']) {
      const found = await problems(DNS_RECORDS, here, form({ address: `${name}.corp.lan` }));
      expect(found.address, name).toMatch(/taken by/);
    }
    expect(await problems(DNS_RECORDS, here, form())).toEqual({});
    expect(
      (await problems(DNS_RECORDS, here, form({ address: 'shop.other.lan' }))).address
    ).toMatch(/corp\.lan/);
  });

  it('does not call its own name taken when it is changed', async () => {
    const object = onCluster(DNS_RECORDS, form());
    cluster({ '/dnsendpoints': [object] });
    const [order] = ordersOf(DNS_RECORDS, [object], here);
    const before = formOf(order);
    const asked = await DNS_RECORDS.ask(here, order);
    expect(problemsIn(asked, 50, before, { others: [], before })).toEqual({});
  });

  it('offers each Gateway once', async () => {
    const metadata = { name: 'shared', namespace: 'infra' };
    cluster({
      '/gateways': [{ metadata, status: { addresses: [{ value: '10.0.0.5' }] } }],
      '/services': [
        {
          metadata: { name: 'behind', namespace: 'infra' },
          spec: { type: 'LoadBalancer' },
          status: { loadBalancer: { ingress: [{ ip: '10.0.0.5' }] } },
        },
      ],
    });
    const { fields } = await DNS_RECORDS.ask(here);
    const target: any = fields.find(f => f.key === 'target');
    expect(target.choices.map((c: any) => c.value)).toEqual(['', '10.0.0.5', 'other']);
    expect(blankForm({ fields }).target).toBe('10.0.0.5');
  });

  it('is sent once external-dns has seen it as it is now', () => {
    const state = (status: any) =>
      ordersOf(DNS_RECORDS, [onCluster(DNS_RECORDS, form(), { status })], here)[0].state.state;
    expect(state(undefined)).toBe('reconciling');
    expect(state({ observedGeneration: 0 })).toBe('reconciling');
    expect(state({ observedGeneration: 1 })).toBe('ready');
  });
});

describe('Grafana dashboards', () => {
  const grafana = (env: Record<string, string> | null) =>
    running({
      metadata: { name: 'grafana', namespace: 'monitoring' },
      spec: {
        template: {
          metadata: { labels: { app: 'grafana' } },
          spec: {
            containers: [
              { name: 'grafana' },
              ...(env
                ? [
                    {
                      name: 'grafana-sc-dashboard',
                      env: Object.entries(env).map(([name, value]) => ({ name, value })),
                    },
                  ]
                : []),
            ],
          },
        },
      },
    });
  const EVERYWHERE = { LABEL: 'grafana_dashboard', LABEL_VALUE: '1', NAMESPACE: 'ALL' };
  const here = around({ 'grafana-dashboard': grafana(EVERYWHERE) });
  const form = { name: 'shop', watch: 'web/Deployment/shop', purpose: '' };

  it('finds what runs from the pods, whatever made them', () => {
    const pod = (namespace: string, name: string, kind?: string, owner?: string, labels = {}) => ({
      metadata: { namespace, name, labels, ownerReferences: kind && [{ kind, name: owner }] },
    });
    expect(
      appsIn([
        pod('web', 'shop-7d9-abc', 'ReplicaSet', 'shop-7d9', { 'pod-template-hash': '7d9' }),
        pod('web', 'shop-7d9-def', 'ReplicaSet', 'shop-7d9', { 'pod-template-hash': '7d9' }),
        pod('web', 'orders-1', 'Cluster', 'orders'),
        pod('web', 'nightly-1-x', 'Job', 'nightly-1'),
        pod('web', 'alone'),
        pod('kube-system', 'dns-1', 'ReplicaSet', 'dns'),
      ])
    ).toEqual(['web/Cluster/orders', 'web/Deployment/shop', 'web/Pod/alone']);
  });

  it.each([
    ['Deployment', 'shop', 'shop-7d9f8b6c5-abcde', 'shop-api-7d9f8b6c5-abcde'],
    ['StatefulSet', 'shop', 'shop-0', 'shop-api-0'],
    ['Pod', 'a.b', 'a.b', 'axb'],
  ])('shows the pods of a %s and no others', (kind, name, its, other) => {
    const matches = new RegExp(`^(?:${podsOf(kind, name)})$`);
    expect(its).toMatch(matches);
    expect(other).not.toMatch(matches);
  });

  it('writes what Grafana’s helper looks for, where the app is', () => {
    const object: any = objectOf(GRAFANA_DASHBOARDS, form, 'admin');
    expect(object.metadata).toMatchObject({
      name: 'shop-dashboard',
      namespace: 'web',
      labels: { grafana_dashboard: '1', 'evocloud.dev/service': 'grafana-dashboard' },
    });
    const [[file, json]]: any = Object.entries(object.data);
    const { uid, panels } = JSON.parse(json);
    expect(file).toBe(`${uid}.json`);
    expect(dashboardPath('web', 'shop')).toBe(`/d/${uid}`);
    expect(new Set(panels.map((p: any) => p.id)).size).toBe(panels.length);
    for (const { expr } of panels.flatMap((p: any) => p.targets)) {
      expect(expr).toContain('namespace="web"');
    }
    expect(keyOf(GRAFANA_DASHBOARDS, form)).toBe('grafana-dashboard/web/shop-dashboard');
  });

  it('never gives two orders the same place in Grafana', () => {
    expect(uidOf('a-b', 'c')).not.toBe(uidOf('a', 'b-c'));
    expect(uidOf('web', 'shop')).toMatch(/^evo-[0-9a-f]{16}$/);
  });

  it('says when Grafana will not see it', () => {
    const state = (env: Record<string, string> | null) =>
      ordersOf(
        GRAFANA_DASHBOARDS,
        [onCluster(GRAFANA_DASHBOARDS, form)],
        around({ 'grafana-dashboard': grafana(env) })
      )[0].state.label;
    expect(state(EVERYWHERE)).toBe('Sent to Grafana');
    expect(state({ ...EVERYWHERE, NAMESPACE: 'monitoring' })).toBe('Not loaded');
    expect(state({ ...EVERYWHERE, LABEL: 'other' })).toBe('Not loaded');
    expect(state(null)).toBe('Not loaded');
  });

  it('reads back what it was ordered with, and changes it whole', async () => {
    const object = onCluster(GRAFANA_DASHBOARDS, form);
    const [order] = ordersOf(GRAFANA_DASHBOARDS, [object], here);
    const before = formOf(order);
    expect(before).toMatchObject({ name: 'shop', watch: 'web/Deployment/shop' });
    vi.mocked(request).mockResolvedValue(object);
    await changeOrder(order, before, { ...before, watch: 'web/' });
    const [path, written]: any = vi.mocked(put).mock.calls[0];
    expect(path).toBe('/api/v1/namespaces/web/configmaps/shop-dashboard');
    expect(Object.keys(written.data)).toEqual(Object.keys(object.data));
    expect(Object.values(written.data)[0]).toContain('pod=~\\".+\\"');
  });

  it('finds the address of Grafana, or a way to it', async () => {
    const service = {
      metadata: { name: 'grafana' },
      spec: { clusterIP: '10.1.1.1', selector: { app: 'grafana' }, ports: [{ port: 80 }] },
    };
    cluster({ '/services': [service] });
    expect(await findGrafana(here.programs!)).toEqual({
      url: null,
      command: 'kubectl port-forward -n monitoring service/grafana 3300:80',
    });
    cluster({
      '/services': [service],
      '/httproutes': [
        {
          metadata: { name: 'g', namespace: 'monitoring' },
          spec: {
            hostnames: ['grafana.corp.lan'],
            rules: [{ backendRefs: [{ name: 'grafana' }] }],
          },
        },
      ],
    });
    expect((await findGrafana(here.programs!)).url).toBe('https://grafana.corp.lan');
  });
});

describe('Dapr connectors', () => {
  const service = (id: string, state = 'ready') => ({
    key: `${id}/web/orders`,
    name: 'orders',
    namespace: 'web',
    service: SERVICES.find(s => s.id === id)!,
    state: { state, label: state },
  });
  const form = (id: string, answers: Form = {}) => ({
    name: 'store',
    target: `${id}/web/orders`,
    use: 'state',
    apps: '',
    purpose: '',
    ...answers,
  });

  const all = Object.entries(LINKED).flatMap(([id, uses]) =>
    Object.entries(uses).map(([use, link]) => [id, use, link] as const)
  );

  it.each(all)('takes the login of %s to %s from its own Secret', (id, use, link) => {
    const made: any = objectOf(DAPR_CONNECTORS, form(id, { use }), null);
    expect(made.spec.type).toBe(link!.type);
    expect(made.metadata.namespace).toBe('web');
    const secrets = made.spec.metadata.filter((m: any) => m.secretKeyRef);
    const { login, settings } = SERVICES.find(s => s.id === id)!;
    expect(secrets).toHaveLength(1);
    expect(secrets[0].secretKeyRef.name).toBe(login('orders'));
    // The same entry an app is told to take the login from.
    expect(settings('orders', 'web').map(s => s.key)).toContain(secrets[0].secretKeyRef.key);
    expect(secrets[0].value).toBeUndefined();
  });

  it.each(all)('goes to where %s answers, to %s', (id, use) => {
    const made: any = objectOf(DAPR_CONNECTORS, form(id, { use }), null);
    const told = SERVICES.find(s => s.id === id)!
      .settings('orders', 'web')
      .map(s => s.value ?? '')
      .join(' ');
    for (const { name, value } of made.spec.metadata) {
      if (name === 'redisHost' || name === 'brokers') {
        expect(told).toContain(value);
      }
    }
  });

  it('asks how to use only what can be used both ways', async () => {
    const { fields } = await DAPR_CONNECTORS.ask(around({}, [service('redis')]));
    const use = fields.find(f => f.key === 'use')!;
    expect(use.when!(form('redis'))).toBe(true);
    expect(use.when!(form('postgresql'))).toBe(false);
    // Left at how the form starts, it still does the one thing it can.
    const made: any = objectOf(DAPR_CONNECTORS, form('rabbitmq', { use: 'state' }), null);
    expect(made.spec.type).toBe('pubsub.rabbitmq');
  });

  it('offers only what Dapr can link to', async () => {
    const here = around({}, [service('postgresql'), service('clickhouse')]);
    const target: any = (await DAPR_CONNECTORS.ask(here)).fields.find(f => f.key === 'target');
    expect(target.choices.map((c: any) => c.value)).toEqual(['postgresql/web/orders']);
  });

  it('is as well as what it links to', () => {
    const object = onCluster(DAPR_CONNECTORS, form('postgresql'));
    const state = (services: any[] | null) =>
      ordersOf(DAPR_CONNECTORS, [object], around({}, services))[0].state;
    expect(state([service('postgresql')]).state).toBe('ready');
    expect(state([service('postgresql', 'reconciling')]).state).toBe('reconciling');
    expect(state([service('postgresql', 'failed')]).state).toBe('failed');
    expect(state([])).toMatchObject({ state: 'failed', message: 'orders is not there any more.' });
    expect(state(null).state).toBe('unknown');
  });

  it('changes only what is different', async () => {
    const object = onCluster(DAPR_CONNECTORS, form('redis', { apps: 'shop' }));
    object.spec.metadata.push({ name: 'redisDB', value: '3' });
    const [order] = ordersOf(DAPR_CONNECTORS, [object], around({}));
    const before = formOf(order);
    expect(before).toMatchObject({ target: 'redis/web/orders', use: 'state', apps: 'shop' });
    vi.mocked(request).mockResolvedValue(object);
    await changeOrder(order, before, { ...before, apps: '' });
    const written: any = vi.mocked(put).mock.calls[0][1];
    expect(written.scopes).toBeUndefined();
    expect(written.spec).toEqual(object.spec);
  });

  it('links to services as they are really ordered', () => {
    for (const id of Object.keys(LINKED)) {
      const each = SERVICES.find(s => s.id === id)!;
      const [main] = serviceObjects(
        each,
        { ...blankForm(each), name: 'orders', namespace: 'web' },
        null
      ).filter(o => o.kind === each.main);
      expect(main.metadata).toMatchObject({ name: 'orders', namespace: 'web' });
    }
  });
});

describe('any of them', () => {
  it('is written with who ordered it and why', async () => {
    vi.mocked(post).mockResolvedValue({ status: { userInfo: { username: 'ada' } } });
    const form = { name: 'shop', watch: 'web/', purpose: ' The shop ' };
    await placeOrder(GRAFANA_DASHBOARDS, form);
    const [path, object]: any = vi.mocked(post).mock.calls.at(-1);
    expect(path).toBe('/api/v1/namespaces/web/configmaps');
    expect(object.metadata.annotations).toMatchObject({
      'evocloud.dev/ordered-by': 'ada',
      'evocloud.dev/purpose': 'The shop',
    });
  });

  it('is installed from a Helm repository where there is no package', () => {
    const [, source, release]: any[] = installOf(DAPR_CONNECTORS.needs, null);
    expect(source.path).toMatch(/\/helmrepositories\/dapr-operator$/);
    expect(source.object.spec).toEqual({
      interval: '12h',
      url: 'https://dapr.github.io/helm-charts',
    });
    expect(release.object.spec.chartRef).toBeUndefined();
    expect(release.object.spec.chart.spec).toEqual({
      chart: 'dapr',
      version: '1.19.*',
      sourceRef: { kind: 'HelmRepository', name: 'dapr-operator', namespace: 'flux-system' },
    });
  });
});
