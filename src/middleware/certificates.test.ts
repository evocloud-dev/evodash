import { patch, post, put, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankForm, problemsIn } from '../clouds/form';
import { Form } from '../clouds/types';
import { chartsFor } from '../k8s/servicePrograms';
import {
  addressesOf,
  CERTIFICATES,
  certificateState,
  findIssuers,
  ownIssuer,
  setUpOwnIssuer,
} from './certificates';
import { changeOrder, deleteOrder, formOf, objectOf, ordersOf, placeOrder } from './orders';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  request: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

const SECRET = '/api/v1/namespaces/web/secrets/shop-tls';
const CERTIFICATE = '/apis/cert-manager.io/v1/namespaces/web/certificates/shop';
const NOW = Date.parse('2026-12-28T12:00:00Z');
const AROUND = { programs: null, services: null };

const ready = { conditions: [{ type: 'Ready', status: 'True' }] };
const FROM_EVOCLOUD = {
  metadata: { name: 'evoidp-issuer' },
  spec: {
    acme: {
      server: 'https://idm.corp.lan/acme/directory',
      solvers: [{ dns01: { rfc2136: {} }, selector: { dnsZones: ['corp.lan'] } }],
    },
  },
  status: ready,
};
const PUBLIC = {
  metadata: { name: 'letsencrypt' },
  spec: {
    acme: {
      server: 'https://acme-v02.api.letsencrypt.org/directory',
      solvers: [{ http01: { ingress: {} } }],
    },
  },
  status: ready,
};
const BROKEN = {
  metadata: { name: 'broken' },
  spec: { ca: { secretName: 'gone' } },
  status: { conditions: [{ type: 'Ready', status: 'False', message: 'secret "gone" not found' }] },
};
const SELF_SIGNED = { metadata: { name: 'start' }, spec: { selfSigned: {} }, status: ready };

const issuersFrom = async (...items: any[]) => {
  vi.mocked(request).mockResolvedValueOnce({ items });
  return (await findIssuers())!;
};

const form = (answers: Form = {}): Form => ({
  name: 'shop',
  namespace: 'web',
  addresses: 'shop.corp.lan',
  issuer: 'evoidp-issuer',
  purpose: '',
  ...answers,
});

const onCluster = (answers: Form = {}, status: any = ready, metadata: any = {}): any => {
  const object = objectOf(CERTIFICATES, form(answers), 'admin');
  return {
    ...object,
    metadata: {
      ...object.metadata,
      creationTimestamp: '2026-12-28T10:00:00Z',
      resourceVersion: '7',
      ...metadata,
    },
    status,
  };
};
const orderOf = (json: any) => ordersOf(CERTIFICATES, [json], AROUND)[0];

const refuse = (status: number) => Promise.reject(Object.assign(new Error('no'), { status }));

beforeEach(() => {
  vi.resetAllMocks();
});

describe('issuers', () => {
  it('leaves out those that only sign with a certificate’s own key', async () => {
    const issuers = await issuersFrom(SELF_SIGNED, FROM_EVOCLOUD);
    expect(issuers.map(i => i.name)).toEqual(['evoidp-issuer']);
  });

  it('knows who trusts each one', async () => {
    const staging = JSON.parse(JSON.stringify(PUBLIC));
    staging.spec.acme.server = 'https://acme-staging-v02.api.letsencrypt.org/directory';
    const issuers = await issuersFrom(FROM_EVOCLOUD, PUBLIC, BROKEN, staging);
    expect(issuers.map(i => i.trust)).toEqual([
      'organisation',
      'public',
      'cluster',
      'organisation',
    ]);
  });

  it('is null, not empty, where the user may not look', async () => {
    vi.mocked(request).mockImplementationOnce(() => refuse(403));
    expect(await findIssuers()).toBeNull();
  });
});

describe('the form', () => {
  /** What the form asks where these are on the cluster. Null: the user may not look. */
  const asked = async (issuers: any[] | null, namespaces: string[] | null = ['web']) => {
    vi.mocked(request).mockImplementation(async (path: string) => {
      const items = path.endsWith('/namespaces')
        ? namespaces?.map(name => ({ metadata: { name } }))
        : issuers;
      return items ? { items } : refuse(403);
    });
    return CERTIFICATES.ask(AROUND);
  };
  const problems = async (issuers: any[] | null, answers: Form) =>
    problemsIn(await asked(issuers), CERTIFICATES.longest, form(answers), {
      others: [],
      before: null,
    });

  it('starts with EvoCloud’s issuer', async () => {
    expect(blankForm(await asked([PUBLIC, FROM_EVOCLOUD])).issuer).toBe('evoidp-issuer');
  });

  it('lets somebody pick when it is not clear which', async () => {
    const other = { ...PUBLIC, metadata: { name: 'other' } };
    expect(blankForm(await asked([PUBLIC, other])).issuer).toBe('');
  });

  it('takes an address under the issuer’s domain and no other', async () => {
    const issuers = [FROM_EVOCLOUD];
    expect(await problems(issuers, {})).toEqual({});
    expect(await problems(issuers, { addresses: '*.corp.lan, corp.lan' })).toEqual({});
    expect((await problems(issuers, { addresses: 'shop.example.com' })).addresses).toMatch(
      /corp\.lan/
    );
    expect((await problems(issuers, { addresses: 'evilcorp.lan' })).addresses).toMatch(/corp\.lan/);
  });

  it('refuses a * where the issuer cannot sign for one', async () => {
    const answers = { issuer: 'letsencrypt', addresses: '*.example.com' };
    expect((await problems([PUBLIC], answers)).addresses).toMatch(/\*/);
  });

  it.each([
    'https://shop.corp.lan',
    'shop.corp.lan/cart',
    'shop.corp.lan:8443',
    '10.0.0.4',
    'shop',
  ])('refuses %s', async addresses => {
    expect((await problems(null, { addresses })).addresses).toBeTruthy();
  });

  it('says why an issuer cannot be used', async () => {
    expect((await problems([BROKEN], { issuer: 'broken' })).issuer).toMatch(/"gone" not found/);
  });

  it('can still be filled in by somebody who may see neither list', async () => {
    const { fields } = await asked(null, null);
    expect(fields.map(f => f.type)).toEqual(['text', 'text', 'text']);
    expect(blankForm({ fields }).issuer).toBe('evoidp-issuer');
  });

  it('reads several addresses, once each', () => {
    expect(addressesOf(' Shop.corp.lan,api.corp.lan  shop.corp.lan,')).toEqual([
      'shop.corp.lan',
      'api.corp.lan',
    ]);
  });
});

describe('ordering', () => {
  it('writes the certificate once the name of its Secret is free', async () => {
    vi.mocked(request).mockImplementation(() => refuse(404));
    vi.mocked(post).mockResolvedValue({ status: { userInfo: { username: 'ada' } } });
    await placeOrder(CERTIFICATES, form({ purpose: 'The shop' }));
    const [path, object] = vi.mocked(post).mock.calls.at(-1) as any;
    expect(path).toBe('/apis/cert-manager.io/v1/namespaces/web/certificates');
    expect(object.spec).toEqual({
      secretName: 'shop-tls',
      dnsNames: ['shop.corp.lan'],
      issuerRef: { group: 'cert-manager.io', kind: 'ClusterIssuer', name: 'evoidp-issuer' },
    });
    expect(object.metadata.annotations).toEqual({
      'evocloud.dev/purpose': 'The shop',
      'evocloud.dev/ordered-by': 'ada',
    });
  });

  it('never writes over a Secret that is there', async () => {
    vi.mocked(request).mockResolvedValue({ metadata: { name: 'shop-tls' } });
    await expect(placeOrder(CERTIFICATES, form())).rejects.toThrow(/shop-tls/);
    expect(post).not.toHaveBeenCalled();
  });

  it('does not go ahead when it cannot tell', async () => {
    vi.mocked(request).mockImplementation(() => refuse(403));
    await expect(placeOrder(CERTIFICATES, form())).rejects.toThrow(/may not look at Secrets/);
    expect(post).not.toHaveBeenCalled();
  });

  it('asks for a Secret’s labels and never for the key in it', async () => {
    vi.mocked(request).mockImplementation(() => refuse(404));
    vi.mocked(post).mockResolvedValue({});
    await placeOrder(CERTIFICATES, form());
    await deleteOrder(orderOf(onCluster()));
    const reads = vi.mocked(request).mock.calls.filter(([path]) => path.includes('/secrets/'));
    expect(reads).toHaveLength(2);
    for (const [, params] of reads as any) {
      expect(params.headers.Accept).toMatch(/PartialObjectMetadata/);
    }
  });
});

describe('reading', () => {
  it('lists only those ordered here, the newest first', () => {
    const other = onCluster({ name: 'other' });
    delete other.metadata.labels;
    const newer = onCluster({ name: 'newer' }, ready, {
      creationTimestamp: '2026-12-28T11:00:00Z',
    });
    const names = ordersOf(CERTIFICATES, [onCluster(), other, newer], AROUND).map(o => o.name);
    expect(names).toEqual(['newer', 'shop']);
  });

  const failed = { type: 'Issuing', status: 'False', reason: 'Failed', message: 'refused' };
  it.each([
    ['Provisioning', 'reconciling', {}],
    ['Ready', 'ready', { ...ready, notAfter: '2027-03-01T00:00:00Z' }],
    ['Expired', 'failed', { ...ready, notAfter: '2026-12-01T00:00:00Z' }],
    ['Failed', 'failed', { conditions: [failed], lastFailureTime: 'x' }],
    ['Not renewed', 'failed', { conditions: [...ready.conditions, failed], lastFailureTime: 'x' }],
  ])('says %s', (label, state, status) => {
    expect(certificateState(onCluster({}, status), NOW)).toMatchObject({ label, state });
  });

  it('says what it waits for: the address first, then what the issuer said', async () => {
    const asked = (name: string, message: string, creationTimestamp: string) => ({
      metadata: { creationTimestamp, annotations: { 'cert-manager.io/certificate-name': name } },
      status: { conditions: [{ type: 'Ready', status: 'False', message }] },
    });
    const requests = [
      asked('shop', 'old', '2026-12-28T10:00:00Z'),
      asked('shop', 'issuer not found', '2026-12-28T11:00:00Z'),
      asked('other', 'not this one', '2026-12-28T12:00:00Z'),
    ];
    let challenges: any[] = [];
    vi.mocked(request).mockImplementation(async (path: string) => ({
      items: path.endsWith('/challenges') ? challenges : requests,
    }));
    const order = orderOf(onCluster({ addresses: '*.corp.lan' }, {}));
    expect(await CERTIFICATES.whyNotYet!(order)).toBe('issuer not found');
    challenges = [{ spec: { dnsName: 'corp.lan' }, status: { reason: 'DNS record not found' } }];
    expect(await CERTIFICATES.whyNotYet!(order)).toBe('DNS record not found');
  });
});

describe('changing', () => {
  it('writes only what is different, onto what is there by now', async () => {
    const now = onCluster({ purpose: 'Old' });
    now.spec.duration = '2160h';
    now.spec.issuerRef.name = 'changed-by-somebody';
    vi.mocked(request).mockResolvedValue(now);
    const order = orderOf(onCluster({ purpose: 'Old' }));
    const before = formOf(order);
    await changeOrder(order, before, {
      ...before,
      addresses: 'shop.corp.lan, api.corp.lan',
      purpose: '',
    });
    const [path, written] = vi.mocked(put).mock.calls[0] as any;
    expect(path).toBe(CERTIFICATE);
    expect(written.spec).toEqual({ ...now.spec, dnsNames: ['shop.corp.lan', 'api.corp.lan'] });
    expect(written.metadata.resourceVersion).toBe('7');
    expect(written.metadata.annotations).toEqual({ 'evocloud.dev/ordered-by': 'admin' });
  });
});

describe('deleting', () => {
  const secretOf = (name: string) => ({
    metadata: { annotations: { 'cert-manager.io/certificate-name': name } },
  });
  const removed = () => vi.mocked(remove).mock.calls.map(([path]) => path);

  it('takes its Secret along, after it', async () => {
    vi.mocked(request).mockResolvedValue(secretOf('shop'));
    await deleteOrder(orderOf(onCluster()));
    expect(removed()).toEqual([CERTIFICATE, SECRET]);
  });

  it('leaves a Secret that is not its own', async () => {
    vi.mocked(request).mockResolvedValue(secretOf('another'));
    await deleteOrder(orderOf(onCluster()));
    expect(removed()).toEqual([CERTIFICATE]);
  });

  it('says so when the Secret could not be deleted', async () => {
    vi.mocked(request).mockImplementation(() => refuse(403));
    await expect(deleteOrder(orderOf(onCluster()))).rejects.toThrow(/still in web/);
  });
});

describe('setting up', () => {
  it('makes an issuer of the cluster’s own, each part after what it needs', async () => {
    await setUpOwnIssuer('cert-manager');
    expect(vi.mocked(patch).mock.calls.map(([path]) => path.split('?')[0])).toEqual([
      '/apis/cert-manager.io/v1/clusterissuers/evocloud-self-signed',
      '/apis/cert-manager.io/v1/namespaces/cert-manager/certificates/evocloud-ca',
      '/apis/cert-manager.io/v1/clusterissuers/evocloud-ca',
    ]);
    const [, root, issuer] = ownIssuer('cert-manager').map(({ object }: any) => object);
    expect(root.spec.isCA).toBe(true);
    expect(issuer.spec.ca.secretName).toBe(root.spec.secretName);
  });

  it('installs cert-manager alone, once', () => {
    expect(chartsFor(CERTIFICATES.needs, null).map(chart => chart.name)).toEqual(['cert-manager']);
  });
});
