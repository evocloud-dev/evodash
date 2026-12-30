import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedHeaders } from './awsSign';
import {
  accountId,
  accountIn,
  blankForm,
  factsOf,
  longestName,
  orderName,
  problemsOf,
  secretOf,
} from './form';
import { readKeyFile } from './google';
import { PROVIDERS } from './index';
import { KINDS } from './kinds';
import { inside, overlap, parseRange, part, writeRange } from './ranges';
import { SAMPLES } from './samples';
import { portsOf, riskyRules } from './shared';
import { Context, Form, KeyRefused, RefField } from './types';

const fresh: Context = { before: null, others: [] };
const cloud = (id: string) => PROVIDERS.find(p => p.id === id)!;
const thing = (id: string) => SAMPLES.find(s => s.id === id)!;
const problems = (id: string, answers: Form, context = fresh) => {
  const { provider, resource, form } = thing(id);
  return problemsOf(provider, resource, { ...form, ...answers }, context);
};
const valuesOf = (id: string, answers: Form = {}): any => {
  const { resource, form } = thing(id);
  return resource.values({ ...form, ...answers });
};

/* What a new cloud, or a new thing on one, has to get right. */

describe.each(PROVIDERS)('$name', provider => {
  it('has names of its own', () => {
    expect(PROVIDERS.filter(p => p.id === provider.id)).toHaveLength(1);
    expect(PROVIDERS.filter(p => p.key.secret === provider.key.secret)).toHaveLength(1);
    const ids = provider.resources.map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has its logo', () => {
    expect(provider.logo.box).toMatch(/^0 0 \d+ \d+$/);
    expect(provider.logo.paths.length).toBeGreaterThan(0);
  });

  it('says how to get its key', () => {
    expect(provider.key.steps.length).toBeGreaterThan(1);
    expect(provider.key.steps[0].link?.url).toMatch(/^https:/);
    provider.key.steps.forEach(({ title, lines, copy }) => {
      expect(title).toBeTruthy();
      lines.forEach(line => expect(line.split('**').length % 2).toBe(1));
      // What is to be copied goes under the line that announces it.
      expect(lines.filter(line => line.endsWith(':'))).toHaveLength(copy ? 1 : 0);
    });
    provider.key.fields.forEach(field => expect(field.problem('')).toBeTruthy());
  });
});

describe.each(SAMPLES)('$id', ({ provider, resource, form }) => {
  it('has a good example in samples.ts, which the form accepts', () => {
    expect(form).toBeTruthy();
    expect(problemsOf(provider, resource, form!, fresh)).toEqual({});
  });

  it('is on a card, one per card', () => {
    expect(KINDS.map(k => k.id)).toContain(resource.kind);
    expect(provider.resources.filter(r => r.kind === resource.kind)).toHaveLength(1);
  });

  it('asks before it is ordered blank', () => {
    expect(problemsOf(provider, resource, blankForm(resource), fresh)).toHaveProperty('name');
  });

  it('picks only from things this cloud has, and takes what those give', () => {
    resource.fields
      .filter((f): f is RefField => f.type === 'ref')
      .forEach(field => {
        const other = provider.resources.find(r => r.id === field.resource)!;
        expect(other).toBeTruthy();
        field.take.forEach(({ output, answer }) => {
          expect(!!output !== !!answer).toBe(true);
          if (answer) {
            expect(['name', ...other.fields.map(f => f.key)]).toContain(answer);
          }
        });
      });
  });

  it('puts no key in the order', () => {
    const text = JSON.stringify(resource.values(form!)).toLowerCase();
    expect(text).not.toMatch(/token|secret|password/);
  });

  it('reads back in words, and says what it costs or does', () => {
    factsOf(resource, form!).forEach(({ v }) => expect(v).not.toMatch(/undefined|null|\[object/));
    expect(resource.beforeApproving(form!).length).toBeGreaterThan(0);
  });

  it('has room for its name in the cluster', () => {
    const longest = longestName(provider, resource);
    expect(longest).toBeGreaterThanOrEqual(30);
    const name = orderName(provider, resource, 'x'.repeat(longest));
    expect(`${name}-tf-runner`.length).toBeLessThanOrEqual(63);
  });
});

/* The forms */

describe('names', () => {
  it.each(['', 'a', 'Web', 'web_01', '-web', 'web-', 'web 1', 'x'.repeat(41)])(
    'refuses "%s"',
    name => expect(problems('hetzner/server', { name })).toHaveProperty('name')
  );

  it('are used once per kind of thing', () => {
    expect(
      problems('hetzner/network', {}, { before: null, others: [{ name: 'demo-01' }] })
    ).toEqual({ name: 'You have one with this name already.' });
  });

  it('keep the rules of the cloud', () => {
    expect(problems('google/network', { name: '1net' }).name).toMatch(/letter/);
    expect(problems('aws/bucket', { name: 'ab' }).name).toMatch(/3/);
    expect(problems('aws/firewall', { name: 'sg-web' }).name).toMatch(/sg-/);
  });
});

describe('subnets', () => {
  const other = { ...thing('aws/subnet').form, name: 'other', number: 5 };

  it('are cut from the network they are in', () => {
    expect(valuesOf('hetzner/subnet').subnets_configs[0]).toMatchObject({
      subnet_number: 2,
      subnet_newbits: 8,
    });
  });

  it('do not overlap, counting all three AWS makes', () => {
    const context = { before: null, others: [other] };
    expect(problems('aws/subnet', { number: 3 }, context).number).toMatch(/other/);
    expect(problems('aws/subnet', { number: 2 }, context)).toEqual({});
    expect(problems('aws/subnet', { number: 8 }, context)).toEqual({});
  });

  it('have to fit', () => {
    expect(problems('aws/subnet', { number: 253 })).toEqual({});
    expect(problems('aws/subnet', { number: 254 })).toHaveProperty('number');
    const network = { ...thing('hetzner/subnet').form!.network, range: '10.0.0.0/24' };
    expect(problems('hetzner/subnet', { network, size: '20', number: 0 }).number).toMatch(
      /smaller/
    );
  });
});

describe('a server', () => {
  const server = (answers: Form) => valuesOf('hetzner/server', answers).hcloud_servers['demo-01'];

  it('is private unless asked', () => {
    expect(server({})).toMatchObject({ enable_public_ip: false, server_role: 'no-cloudinit' });
    expect(server({ open: true })).toMatchObject({ enable_public_ip: true });
  });

  it('reaches the internet through the network’s own router', () => {
    expect(server({ internet: true })).toMatchObject({
      server_role: 'cloudinit-nat',
      vpc_gateway_ip: '10.0.0.1',
    });
    expect(server({ internet: true, open: true })).not.toHaveProperty('vpc_gateway_ip');
  });

  it('runs Rocky Linux where the internet gateway comes in', () => {
    const system = (answers: Form) => problems('hetzner/server', answers).system;
    for (const answers of [{ job: 'gateway' }, { internet: true }]) {
      expect(system({ ...answers, system: 'ubuntu-26.04' })).toMatch(/Rocky/);
      expect(system({ ...answers, system: 'rocky-10' })).toBeUndefined();
      expect(system({ ...answers, system: 'rocky-8' })).toBeUndefined();
    }
    // With an address of its own it does not go through the gateway.
    expect(system({ internet: true, open: true, system: 'ubuntu-26.04' })).toBeUndefined();
    expect(system({ system: 'ubuntu-26.04' })).toBeUndefined();
  });

  it('can be the way out for the others', () => {
    expect(server({ job: 'gateway' })).toMatchObject({
      server_role: 'cloudinit-gateway',
      enable_public_ip: true,
      VPC_CIDR: '10.0.0.0/16',
    });
  });

  it('gets a private IP only from its own network', () => {
    expect(server({ privateIp: '10.0.0.9' }).private_ip).toBe('10.0.0.9');
    expect(problems('hetzner/server', { privateIp: '10.1.0.9' })).toHaveProperty('privateIp');
  });

  it('grows but does not shrink, and is asked only what can change', () => {
    const before = { ...thing('hetzner/server').form!, size: 'cx33' };
    const context = { before, others: [] };
    expect(problems('hetzner/server', { size: 'cx43' }, context)).toEqual({});
    expect(problems('hetzner/server', { size: 'cx23', network: null }, context)).toEqual({
      size: expect.stringMatching(/bigger/),
    });
  });
});

it('wants a value taken from elsewhere to look right', () => {
  const typed = { from: null, id: 'my-net', range: '10.0.0.0/16' };
  expect(problems('hetzner/subnet', { network: typed }).network).toMatch(/number/);
  expect(problems('aws/route', { gateway: null }).gateway).toMatch(/order it first/);
});

it('allows one internet gateway per AWS network', () => {
  const others = [{ ...thing('aws/gateway').form, name: 'first' }];
  expect(problems('aws/gateway', {}, { before: null, others }).network).toMatch(/first/);
});

it('sends each kind of AWS subnet to its own route table', () => {
  expect(valuesOf('aws/route')).toEqual({
    PUBLIC_ROUTE_TABLE_ID: 'rtb-1',
    PUBLIC_SUBNET_IDS: { a: 'subnet-1', b: 'subnet-2' },
  });
});

describe('firewall rules', () => {
  it('take a port or a range of them', () => {
    expect(portsOf(' 443 ')).toEqual([443, 443]);
    expect(portsOf('8000-8100')).toEqual([8000, 8100]);
    ['', '0', '70000', '90-80', '1-2-3', 'http'].forEach(p => expect(portsOf(p)).toBeNull());
  });

  it('are pointed out when they let everyone at something private', () => {
    const rule = { port: '20-25', protocol: 'tcp' as const, from: '0.0.0.0/0' };
    expect(riskyRules([rule])).toHaveLength(1);
    expect(riskyRules([{ ...rule, from: '10.0.0.0/8' }])).toEqual([]);
    expect(riskyRules([{ ...rule, port: '443' }])).toEqual([]);
  });
});

describe('address ranges', () => {
  const range = (text: string) => parseRange(text)!;

  it('are read when written from their first address', () => {
    expect(writeRange(range('10.0.0.0/16'))).toBe('10.0.0.0/16');
    ['10.0.0.1/16', '10.0.0.0', '10.0.0/16', '256.0.0.0/8', '10.0.0.0/33', 'x'].forEach(text =>
      expect(parseRange(text)).toBeNull()
    );
  });

  it('are cut and compared', () => {
    expect(writeRange(part(range('10.0.0.0/16'), 24, 255)!)).toBe('10.0.255.0/24');
    expect(part(range('10.0.0.0/16'), 24, 256)).toBeNull();
    expect(overlap(range('10.0.0.0/16'), range('10.0.4.0/24'))).toBe(true);
    expect(overlap(range('10.0.0.0/24'), range('10.0.1.0/24'))).toBe(false);
    expect(inside(range('192.168.4.0/24'), range('192.168.0.0/16'))).toBe(true);
  });
});

/* Asking a provider whether a key works */

describe('checking a key', () => {
  const answers = (...replies: [number, string][]) => {
    const mock = vi.fn();
    replies.forEach(([status, body]) => mock.mockResolvedValueOnce(new Response(body, { status })));
    vi.stubGlobal('fetch', mock);
    return mock;
  };
  afterEach(() => vi.unstubAllGlobals());

  describe('of Hetzner', () => {
    const check = () => cloud('hetzner').key.check({ HCLOUD_TOKEN: 'made-up' });

    it('accepts one that may write', async () => {
      const mock = answers([200, '{}'], [422, '{"error":{"code":"invalid_input"}}']);
      await expect(check()).resolves.toBeNull();
      expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer made-up');
    });

    it('refuses an unknown one and a read-only one', async () => {
      answers([401, '{}']);
      await expect(check()).rejects.toThrow(KeyRefused);
      answers([200, '{}'], [403, '{"error":{"code":"token_readonly"}}']);
      await expect(check()).rejects.toThrow(/Read & Write/);
      // It points at the step that says to choose that.
      answers([200, '{}'], [403, '{"error":{"code":"token_readonly"}}']);
      const { step } = await check().catch(err => err);
      expect(cloud('hetzner').key.steps[step - 1].lines.join()).toMatch(/Read & Write/);
    });

    it('does not blame the key when Hetzner is down', async () => {
      answers([503, '']);
      await expect(check()).rejects.not.toThrow(KeyRefused);
    });
  });

  describe('of AWS', () => {
    const values = {
      AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE',
      AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      AWS_REGION: 'eu-west-1',
    };
    const check = () => cloud('aws').key.check(values);

    it('says whose it is, and never sends the secret', async () => {
      const mock = answers([200, '<Account>123456789012</Account>']);
      await expect(check()).resolves.toBe('account 123456789012');
      expect(mock.mock.calls[0][0]).toBe('https://sts.eu-west-1.amazonaws.com/');
      expect(JSON.stringify(mock.mock.calls)).not.toContain(values.AWS_SECRET_ACCESS_KEY);
    });

    it.each(['InvalidClientTokenId', 'SignatureDoesNotMatch'])('refuses on %s', async code => {
      answers([403, `<Error><Code>${code}</Code></Error>`]);
      await expect(check()).rejects.toThrow(KeyRefused);
    });

    it('signs as curl --aws-sigv4 does', async () => {
      const headers = await signedHeaders({
        host: '127.0.0.1:8791',
        body: 'Action=GetCallerIdentity&Version=2011-06-15',
        region: 'us-east-1',
        service: 'sts',
        id: values.AWS_ACCESS_KEY_ID,
        secret: values.AWS_SECRET_ACCESS_KEY,
        now: new Date('2026-12-28T13:35:45Z'),
      });
      expect(headers.Authorization).toMatch(
        /Signature=3607730e419dcc7b114a508a0177e45b43f9f221834dc9b262d89a210550d1f7$/
      );
    });
  });

  describe('of Google', () => {
    const keyFile = async () => {
      const pair = await crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
      );
      const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
      const text = btoa(String.fromCharCode(...der));
      return {
        pair,
        json: JSON.stringify({
          type: 'service_account',
          project_id: 'demo',
          client_email: 'evocloud@demo.example',
          private_key: `-----BEGIN PRIVATE KEY-----\n${text}\n-----END PRIVATE KEY-----\n`,
        }),
      };
    };
    const check = (file: string) => cloud('google').key.check({ 'credentials.json': file });

    it('signs in with it, then asks for the networks', async () => {
      const { pair, json } = await keyFile();
      const mock = answers([200, '{"access_token":"t"}'], [200, '{}']);
      await expect(check(json)).resolves.toBe('project demo');

      const [head, claims, signature] = mock.mock.calls[0][1].body.get('assertion').split('.');
      const raw = (text: string) =>
        Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const isValid = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        pair.publicKey,
        raw(signature),
        new TextEncoder().encode(`${head}.${claims}`)
      );
      expect(isValid).toBe(true);
      expect(JSON.stringify(mock.mock.calls)).not.toContain('PRIVATE KEY');
    });

    it('refuses a deleted one, one without the role, and a damaged file', async () => {
      const { json } = await keyFile();
      answers([400, '{"error":"invalid_grant"}']);
      await expect(check(json)).rejects.toThrow(/deleted/);
      answers([200, '{"access_token":"t"}'], [403, '{}']);
      await expect(check(json)).rejects.toMatchObject({
        message: expect.stringMatching(/Compute Network Admin/),
        step: 2,
      });
      answers(
        [200, '{"access_token":"t"}'],
        [403, '{"error":{"details":[{"reason":"SERVICE_DISABLED"}]}}']
      );
      await expect(check(json)).rejects.toMatchObject({
        message: expect.stringMatching(/Compute Engine API is off/),
        step: 1,
      });
      const broken = JSON.stringify({ ...JSON.parse(json), private_key: 'AAAA' });
      await expect(check(broken)).rejects.toThrow(/damaged/);
    });

    it('knows a service account key from other files', () => {
      expect(readKeyFile('{"type":"authorized_user"}')).toBeNull();
      expect(readKeyFile('not json')).toBeNull();
    });
  });
});

describe('an account', () => {
  it('has a plain, short name in the cluster', () => {
    expect(accountId('Work', [])).toBe('work');
    expect(accountId(' Société Générale ', [])).toBe('societe-gene');
    expect(accountId('My -- AWS!', [])).toBe('my-aws');
    expect(accountId('日本', [])).toBe('account');
  });

  it('never has the name of another', () => {
    expect(accountId('Work', ['work'])).toBe('work-2');
    expect(accountId('work', ['work', 'work-2'])).toBe('work-3');
    expect(accountId('a long client one', ['a-long-clien'])).toBe('a-long-cli-2');
    expect(accountId('a long cl ient', ['a-long-cl-ie'])).toBe('a-long-cl-2');
  });

  it.each(PROVIDERS)('is found by its Secret: $id', provider => {
    ['', 'work', 'work-2'].forEach(id =>
      expect(accountIn(provider, secretOf(provider, id))).toBe(id)
    );
    expect(accountIn(provider, 'something-else')).toBeNull();
  });

  it('leaves room for a name, and for the pod named after the order', () => {
    PROVIDERS.forEach(provider =>
      provider.resources.forEach(resource => {
        const longest = longestName(provider, resource, 'twelve-chars');
        expect(longest).toBeGreaterThanOrEqual(12);
        const name = orderName(provider, resource, 'x'.repeat(longest), 'twelve-chars');
        expect(`${name}-tf-runner`.length).toBeLessThanOrEqual(63);
      })
    );
  });
});
