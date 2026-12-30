import { patch, post, put, remove, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankForm, problemsIn } from '../clouds/form';
import { Form } from '../clouds/types';
import { chartsFor, installOf } from '../k8s/servicePrograms';
import {
  changeOrder,
  formOf,
  namespaceIn,
  objectOf,
  ordersOf,
  placeOrder,
  previewOf,
} from '../middleware/orders';
import { Around, Middleware } from '../middleware/types';
import { GROUPS } from '../pages/selfCheckout/products';
import { AI } from '.';
import { AI_GATEWAY, modelsIn, settingsOf } from './gateway';
import { MCP_SERVERS, TOOLS } from './mcpServers';
import { AI_MODELS, MODELS, whyStopped } from './models';
import { ask } from './tryIt';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  request: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

const refuse = (status: number) => Promise.reject(Object.assign(new Error('no'), { status }));

/** What the cluster has, by a part of the path. Anything else is not there. */
const cluster = (has: Record<string, any>) =>
  vi.mocked(request).mockImplementation(async (path: string) => {
    const found = Object.keys(has).find(part => path.includes(part));
    return !found ? refuse(404) : Array.isArray(has[found]) ? { items: has[found] } : has[found];
  });

const around = (services: any[] = []): Around => ({ programs: null, services });
const namespace = (name: string) => ({ metadata: { name }, status: { phase: 'Active' } });
const server = (memory: string, more: object = {}) => ({
  status: { allocatable: { memory, cpu: '4', ...more } },
});

const model = (form: Form = {}): Form => ({
  name: 'tiny',
  namespace: 'web',
  model: 'qwen3.5-0.8b',
  cores: '2',
  ...form,
});
const gateway = (form: Form = {}): Form => ({
  name: 'ai',
  namespace: 'web',
  'own:web/tiny': true,
  ...form,
});
const tool = (form: Form = {}): Form => ({
  name: 'reader',
  namespace: 'web',
  tool: 'web-pages',
  ...form,
});

const onCluster = (kind: Middleware, form: Form, status: object = {}): any => {
  const object: any = objectOf(kind, form, 'admin');
  return JSON.parse(
    JSON.stringify({
      ...object,
      metadata: { ...object.metadata, uid: 'u1', creationTimestamp: '2026-12-28T10:00:00Z' },
      status,
    })
  );
};
const orderOf = (kind: Middleware, form: Form, status?: object) =>
  ordersOf(kind, [onCluster(kind, form, status)], around())[0];
const containerOf = (object: any) => object.spec.template.spec.containers[0];

const problems = async (kind: Middleware, form: Form, services: any[] = []) => {
  const asked = await kind.ask(around(services));
  return problemsIn(
    asked,
    kind.longest,
    { ...blankForm(asked), ...form },
    {
      others: [],
      before: null,
    }
  );
};

/** Saves a form over an order, as the page does, and hands back what was sent. */
async function save(kind: Middleware, before: Form, patchOf: Form) {
  const order = orderOf(kind, before);
  cluster({ [`/${kind.api.plural}/`]: order.object });
  const opened = formOf(order);
  await changeOrder(order, opened, { ...opened, ...patchOf });
  return vi.mocked(put).mock.calls[0][1] as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  cluster({ '/namespaces': [namespace('web')], '/nodes': [server('16Gi')], '/statefulsets': [] });
  vi.mocked(post).mockImplementation(async (_path, object: any) => ({
    ...object,
    metadata: { ...object.metadata, uid: 'u1' },
  }));
  vi.mocked(remove).mockResolvedValue({});
});

describe('the page', () => {
  it('has something behind every card', () => {
    const cards = GROUPS.find(g => g.id === 'ai-plugins')!.sections.flatMap(s => s.products);
    expect(cards.map(c => c.id)).toEqual(AI.map(({ id }) => id));
  });

  it.each([
    [AI_MODELS, model()],
    [AI_GATEWAY, gateway()],
    [MCP_SERVERS, tool()],
  ])('gives back the form %# was ordered with', (kind, form) => {
    const order = orderOf(kind, { ...form, purpose: 'to try' });
    expect(formOf(order)).toMatchObject(
      kind === AI_MODELS ? { ...form, cores: 2 } : { ...form, purpose: 'to try' }
    );
  });
});

describe('AI Models', () => {
  it('asks for a namespace, and nothing else that is not filled in', async () => {
    expect(await problems(AI_MODELS, { name: 'tiny' })).toEqual({ namespace: 'Pick one.' });
    expect(await problems(AI_MODELS, model())).toEqual({});
  });

  it('refuses a model no server has the memory for', async () => {
    expect((await problems(AI_MODELS, model({ model: 'gpt-oss-20b' }))).model).toBe(
      'It needs 17 GB of memory, and the largest server here has 16 GB.'
    );
    cluster({ '/namespaces': [namespace('web')], '/nodes': [server('8Gi'), server('32Gi')] });
    expect(await problems(AI_MODELS, model({ model: 'gpt-oss-20b' }))).toEqual({});
  });

  it('does not judge where the user may not look at servers', async () => {
    cluster({ '/namespaces': [namespace('web')] });
    expect(await problems(AI_MODELS, model({ model: 'gpt-oss-20b' }))).toEqual({});
  });

  it('offers a graphics card only where there is one', async () => {
    const keys = async () => (await AI_MODELS.ask(around())).fields.map(f => f.key);
    expect(await keys()).not.toContain('gpu');
    cluster({ '/nodes': [server('16Gi', { 'nvidia.com/gpu': '1' })] });
    expect(await keys()).toContain('gpu');
    const object = onCluster(AI_MODELS, model({ gpu: true }));
    expect(containerOf(object).image).toContain('server-cuda');
    expect(containerOf(object).resources.limits['nvidia.com/gpu']).toBe('1');
  });

  it('has more memory than the file is large, and room for the file on its disk', () => {
    for (const { id, download, memory } of MODELS) {
      const { spec } = onCluster(AI_MODELS, model({ model: id }));
      const disk = parseInt(spec.volumeClaimTemplates[0].spec.resources.requests.storage, 10);
      expect(disk, id).toBeGreaterThan(download);
      expect(memory, id).toBeGreaterThan(download + 1);
    }
  });

  it('takes one from Hugging Face', async () => {
    const other = { model: 'other', repo: 'a/b-GGUF', file: 'b.gguf', memory: '4', download: '3' };
    expect(await problems(AI_MODELS, model(other))).toEqual({});
    expect(
      await problems(AI_MODELS, model({ ...other, repo: 'https://hf.co/a/b', file: 'b.bin' }))
    ).toMatchObject({ repo: expect.any(String), file: expect.any(String) });
    expect(formOf(orderOf(AI_MODELS, model(other)))).toMatchObject({
      model: 'other',
      repo: 'a/b-GGUF',
      file: 'b.gguf',
      memory: 4,
    });
  });

  it('is found by its name, and nothing else is', () => {
    const [object, service] = previewOf(AI_MODELS, model()) as any[];
    expect(service.metadata.name).toBe('tiny');
    expect(object.spec.template.metadata.labels).toEqual(service.spec.selector);
    expect(object.spec.selector.matchLabels).toEqual(service.spec.selector);
  });

  it('changes how many processors it may use, and leaves the rest', async () => {
    const next = await save(AI_MODELS, model(), { cores: '4' });
    const before = containerOf(onCluster(AI_MODELS, model()));
    expect(containerOf(next)).toEqual({
      ...before,
      args: before.args.map((a: string, i: number) =>
        before.args[i - 1] === '--threads' ? '4' : a
      ),
      resources: {
        requests: { cpu: '1000m', memory: '2Gi' },
        limits: { cpu: '4', memory: '2Gi' },
      },
    });
    expect(patch).not.toHaveBeenCalled();
  });

  // llama.cpp takes `--name value` and stops at `--name=value`.
  it('gives every setting its value on its own', () => {
    for (const { id } of MODELS) {
      const { args } = containerOf(onCluster(AI_MODELS, model({ model: id })));
      expect(
        args.filter((a: string) => a.includes('=')),
        id
      ).toEqual([]);
    }
  });

  it('says why it stopped', () => {
    const pod = (terminated: object) => ({
      status: { containerStatuses: [{ lastState: { terminated } }] },
    });
    expect(whyStopped([pod({ reason: 'OOMKilled', exitCode: 137 })])).toContain(
      'ran out of memory'
    );
    expect(whyStopped([pod({ exitCode: 1, message: 'a\nno such file\n' })])).toContain(
      'no such file'
    );
    expect(whyStopped([pod({ exitCode: 0, message: 'bye' })])).toBeNull();
    expect(whyStopped([{}])).toBeNull();
  });
});

describe('AI Gateway', () => {
  const tiny = onCluster(AI_MODELS, model());
  const other = onCluster(AI_MODELS, model({ namespace: 'shop' }));
  beforeEach(() => {
    cluster({ '/namespaces': [namespace('web')], '/statefulsets': [tiny] });
  });

  it('needs at least one model', async () => {
    const none = { name: 'ai', namespace: 'web', 'own:web/tiny': false };
    expect(await problems(AI_GATEWAY, none)).toEqual({
      gemini: 'Switch on at least one of them.',
    });
    expect(await problems(AI_GATEWAY, gateway())).toEqual({});
  });

  it('cannot tell two models of one name apart', async () => {
    cluster({ '/namespaces': [namespace('web')], '/statefulsets': [tiny, other] });
    const both = gateway({ 'own:shop/tiny': true });
    expect(Object.keys(await problems(AI_GATEWAY, both))).toEqual(['own:shop/tiny']);
  });

  it('wants the key of an outside provider', async () => {
    expect(await problems(AI_GATEWAY, gateway({ openai: true }))).toEqual({
      openaiKey: 'This field is required.',
    });
  });

  it('lets nobody in without a key', () => {
    expect(settingsOf(gateway()).llm.policies.apiKey.mode).toBe('strict');
  });

  it('keeps keys out of everything but the Secrets', async () => {
    const form = gateway({ openai: true, openaiKey: ' made-up-key ' });
    await placeOrder(AI_GATEWAY, form);
    const sent = vi.mocked(post).mock.calls.map(([, object]) => object as any);
    const written = sent.filter(o => o.kind && o.kind !== 'SelfSubjectReview');
    const secrets = written.filter(o => o.kind === 'Secret');
    expect(JSON.stringify(written.filter(o => o.kind !== 'Secret'))).not.toContain('made-up-key');
    expect(secrets.map(s => s.metadata.name)).toEqual(['ai-login', 'ai-providers']);
    expect(secrets[0].stringData.key).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(secrets[1].stringData).toEqual({ OPENAI_API_KEY: 'made-up-key' });
    expect(secrets.every(s => s.metadata.ownerReferences[0].uid === 'u1')).toBe(true);
    const shown = JSON.stringify(previewOf(AI_GATEWAY, form));
    expect(shown).not.toContain('made-up-key');
    expect(shown).toContain('(not shown)');
    expect(JSON.stringify(formOf(orderOf(AI_GATEWAY, form)))).not.toContain('made-up-key');
  });

  it('takes everything back when a part is refused', async () => {
    vi.mocked(post).mockImplementation(async (path: string, object: any) =>
      path.endsWith('/services') ? refuse(409) : { ...object, metadata: { uid: 'u1' } }
    );
    await expect(placeOrder(AI_GATEWAY, gateway())).rejects.toMatchObject({ status: 409 });
    expect(remove).toHaveBeenCalledWith('/apis/apps/v1/namespaces/web/deployments/ai');
  });

  it('puts in a new provider, and starts anew to read its key', async () => {
    const next = await save(AI_GATEWAY, gateway(), { anthropic: true, anthropicKey: 'made-up' });
    expect(modelsIn(next)).toMatchObject({ own: ['tiny'], outside: [{ id: 'anthropic' }] });
    expect(next.spec.template.metadata.annotations).toHaveProperty(['evocloud.dev/keys-changed']);
    expect(patch).toHaveBeenCalledWith(
      '/api/v1/namespaces/web/secrets/ai-providers',
      expect.objectContaining({ stringData: { ANTHROPIC_API_KEY: 'made-up' } })
    );
  });

  it('forgets the key of one that is taken out', async () => {
    const next = await save(AI_GATEWAY, gateway({ openai: true, openaiKey: 'x' }), {
      openai: false,
    });
    expect(modelsIn(next).outside).toEqual([]);
    expect(vi.mocked(patch).mock.calls[0][1]).toMatchObject({ data: { OPENAI_API_KEY: null } });
  });

  it('touches no key when only the note changes', async () => {
    const before = gateway({ openai: true, openaiKey: 'x' });
    const next = await save(AI_GATEWAY, before, { purpose: 'for the shop' });
    expect(patch).not.toHaveBeenCalled();
    expect(next.spec).toEqual(onCluster(AI_GATEWAY, before).spec);
  });

  it('keeps a model that is gone in the form until it is switched off', async () => {
    cluster({ '/statefulsets': [] });
    const { fields } = await AI_GATEWAY.ask(around(), orderOf(AI_GATEWAY, gateway()));
    expect(fields[0]).toMatchObject({ key: 'own:web/tiny', hint: 'Not there any more.' });
  });

  it('is ready only once the newest settings run', () => {
    const state = (status: object, generation = 2) => {
      const object = onCluster(AI_GATEWAY, gateway(), status);
      object.metadata.generation = generation;
      return AI_GATEWAY.describe(object, around()).state.state;
    };
    const one = { replicas: 1, updatedReplicas: 1, availableReplicas: 1 };
    expect(state({ ...one, observedGeneration: 2 })).toBe('ready');
    expect(state({ ...one, observedGeneration: 1 })).toBe('reconciling');
    expect(state({ ...one, replicas: 2, observedGeneration: 2 })).toBe('reconciling');
    expect(state({})).toBe('reconciling');
  });
});

describe('MCP Servers', () => {
  const orders = {
    key: 'postgresql/shop/orders',
    name: 'orders',
    namespace: 'shop',
    service: { id: 'postgresql' },
  };

  it('installs what ToolHive needs before ToolHive', () => {
    const names = chartsFor(MCP_SERVERS.needs!, null).map(c => c.name);
    expect(names).toEqual(['toolhive-operator-crds', 'toolhive-operator']);
    const releases = installOf(MCP_SERVERS.needs!, null)
      .map(({ object }) => object as any)
      .filter(o => o.kind === 'HelmRelease');
    expect(releases[0].spec.dependsOn).toBeUndefined();
    expect(releases[1].spec.dependsOn).toEqual([
      { name: 'toolhive-operator-crds', namespace: 'toolhive-system' },
    ]);
  });

  it('asks for a database only where it reads one, and goes where that is', async () => {
    expect(await problems(MCP_SERVERS, tool())).toEqual({});
    const reads = tool({ tool: 'postgresql', namespace: '' });
    expect((await problems(MCP_SERVERS, reads)).database).toContain('Order PostgreSQL');
    expect(await problems(MCP_SERVERS, reads, [orders])).toEqual({});
    expect(namespaceIn(MCP_SERVERS, { ...reads, database: orders.key })).toBe('shop');
  });

  it('only reads a database, with a login it never shows', () => {
    const { spec } = onCluster(
      MCP_SERVERS,
      tool({ tool: 'postgresql', database: 'postgresql/shop/orders' })
    );
    expect(spec.env).toContainEqual({ name: 'POSTGRES_HOST', value: 'orders-rw.shop.svc' });
    expect(spec.env).toContainEqual({
      name: 'POSTGRES_QUERY_PARAMS',
      value: 'default_transaction_read_only=on',
    });
    expect(spec.secrets.every((s: any) => s.name === 'orders-app')).toBe(true);
  });

  it('keeps others out of what is private, and gives the cluster one no way to write', () => {
    const kinds = (form: Form) => previewOf(MCP_SERVERS, form).map((o: any) => o.kind);
    expect(kinds(tool({ tool: 'vulnerabilities' }))).toEqual(['MCPServer']);
    const [server, policy, account, binding] = previewOf(
      MCP_SERVERS,
      tool({ tool: 'kubernetes' })
    ) as any[];
    expect(server.spec.args).toEqual(['--read-write=false']);
    expect(policy.kind).toBe('NetworkPolicy');
    expect(server.spec.serviceAccount).toBe(account.metadata.name);
    expect(binding).toMatchObject({ kind: 'RoleBinding', roleRef: { name: 'view' } });
  });

  it('keeps the one that opens web pages out of the network inside', () => {
    const [, policy] = previewOf(MCP_SERVERS, tool()) as any[];
    expect(policy.spec.policyTypes).toEqual(['Egress']);
    expect(policy.spec.egress[0].to[0].ipBlock.except).toContain('169.254.0.0/16');
  });

  it('runs any other one, with its key in a Secret', async () => {
    const form = tool({
      tool: 'other',
      image: 'ghcr.io/a/b:1',
      speaks: 'stdio',
      args: 'stdio  --read-only',
      keyName: 'TOKEN',
      keyValue: 'made-up',
    });
    expect(await problems(MCP_SERVERS, form)).toEqual({});
    const [server, secret] = previewOf(MCP_SERVERS, form) as any[];
    expect(server.spec).toMatchObject({
      image: 'ghcr.io/a/b:1',
      transport: 'stdio',
      args: ['stdio', '--read-only'],
      secrets: [{ name: 'reader-key', key: 'key', targetEnvName: 'TOKEN' }],
    });
    expect(secret.stringData).toEqual({ key: '(not shown)' });
    const next = await save(MCP_SERVERS, form, { args: '' });
    expect(next.spec).not.toHaveProperty('args');
    expect(next.spec.secrets).toEqual(server.spec.secrets);
  });

  it('pins every image to a version', () => {
    for (const { id, image } of TOOLS) {
      expect(image, id).toMatch(/:v?\d+\.\d+\.\d+$/);
    }
  });
});

describe('trying a model', () => {
  const answers = (choice: object) => vi.mocked(request).mockResolvedValue({ choices: [choice] });

  it('sends the whole talk to the model and hands back its words', async () => {
    answers({ message: { content: ' Hi! ' }, finish_reason: 'stop' });
    expect(await ask('web', 'tiny', [{ role: 'user', content: 'Hello' }])).toBe('Hi!');
    const [path, options] = vi.mocked(request).mock.calls[0] as any;
    expect(path).toBe('/api/v1/namespaces/web/services/tiny:8080/proxy/v1/chat/completions');
    expect(JSON.parse(options.body).messages).toEqual([{ role: 'user', content: 'Hello' }]);
  });

  it('says so when there is no answer', async () => {
    answers({ message: { content: '' }, finish_reason: 'length' });
    expect(await ask('web', 'tiny', [])).toContain('used up its room');
  });
});
