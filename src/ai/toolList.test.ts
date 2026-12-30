import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankForm, factsOf, matching, problemsIn } from '../clouds/form';
import { Form } from '../clouds/types';
import { formOf, objectOf, ordersOf, previewOf } from '../middleware/orders';
import { isPrivate, MCP_SERVERS } from './mcpServers';
import { answerKey, findTools, ListedTool, programOf, readableName, toolsFrom } from './toolList';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
  request: vi.fn(async () => ({
    items: [{ metadata: { name: 'web' }, status: { phase: 'Active' } }],
  })),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/lib/k8s/crd', () => ({ makeCustomResourceClass: vi.fn() }));

/** An entry as ToolHive's list has it. */
const entry = (id: string, parcel: object = {}, added: object = {}, more: object = {}) => {
  const image = `ghcr.io/makers/${id}:1.2.3`;
  return {
    name: `io.github.stacklok/${id}`,
    title: id.toUpperCase(),
    description: `Works with ${id}`,
    repository: { url: `https://github.com/makers/${id}` },
    packages: [{ registryType: 'oci', identifier: image, transport: { type: 'stdio' }, ...parcel }],
    _meta: {
      'io.modelcontextprotocol.registry/publisher-provided': {
        'io.github.stacklok': {
          [image]: { tier: 'Official', tools: ['look', 'write'], tags: ['code'], ...added },
        },
      },
    },
    ...more,
  };
};
const HUB = entry('hub', {
  environmentVariables: [
    { name: 'HUB_TOKEN', description: 'Your token', isRequired: true, isSecret: true },
    { name: 'HUB_API_URL', description: 'Where it is' },
    { name: 'MODE', default: 'read' },
    { name: 'BACKUP_KEY', isSecret: true },
  ],
});
const read = (...servers: object[]) => toolsFrom({ data: { servers } }, []);

describe('the list', () => {
  it('says what a tool is, who made it and how to run it', () => {
    const http = { transport: { type: 'streamable-http', url: 'http://localhost:9090' } };
    expect(read(entry('maps', http, { args: ['serve'], tier: 'Community' }))[0]).toMatchObject({
      label: 'MAPS',
      from: 'Community, ghcr.io/makers/maps',
      link: 'https://github.com/makers/maps',
      can: ['look', 'write'],
      image: 'ghcr.io/makers/maps:1.2.3',
      port: 9090,
      args: ['serve'],
    });
    expect(read(HUB)[0].port).toBeUndefined();
  });

  it('leaves out what cannot run here', () => {
    const hosted = { ...entry('hosted'), packages: undefined, remotes: [{ url: 'https://x' }] };
    const npm = entry('npm', { registryType: 'npm' });
    const old = entry('old', { transport: { type: 'sse', url: 'http://localhost:1' } });
    const readable = entry('readable', {
      packageArguments: [{ type: 'named', name: '--key', value: '{KEY}' }],
    });
    expect(read(hosted, npm, old, readable, entry('filesystem'))).toEqual([]);
  });

  it('leaves out what EvoCloud offers already, whatever the version', () => {
    expect(programOf('localhost:5000/a/b:1@sha256:00')).toBe('localhost:5000/a/b');
    expect(toolsFrom({ data: { servers: [HUB] } }, ['ghcr.io/makers/hub'])).toEqual([]);
  });

  it('does not trip over an entry that makes no sense', () => {
    const odd = [
      null,
      'x',
      {},
      { name: 'a', packages: 'b' },
      entry('bad', { identifier: 'a b;c' }),
    ];
    expect(read(...(odd as object[]), HUB).map(t => t.label)).toEqual(['HUB']);
    expect(toolsFrom(null, [])).toEqual([]);
    const link = entry('sly', {}, {}, { repository: { url: 'javascript:alert(1)' } });
    expect(read(link)[0].link).toBeUndefined();
  });

  it('is searched by every word, names first', () => {
    const tools = read(entry('code'), entry('api'), HUB);
    expect(matching(tools, 'code').map(t => t.label)).toEqual(['CODE', 'API', 'HUB']);
    expect(matching(tools, ' HUB works ').map(t => t.label)).toEqual(['HUB']);
    expect(matching(tools, 'nothing')).toEqual([]);
    expect(matching(tools, '')).toHaveLength(3);
  });

  it('is read again after it failed, and only once after that', async () => {
    const answer = vi.fn();
    vi.stubGlobal('fetch', answer);
    answer.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(findTools([])).rejects.toThrow('503');
    answer.mockResolvedValue({ ok: true, json: async () => ({ data: { servers: [HUB] } }) });
    expect(await findTools([])).toHaveLength(1);
    expect(await findTools([])).toHaveLength(1);
    expect(answer).toHaveBeenCalledTimes(2);
  });
});

describe('ordering one', () => {
  let hub: ListedTool;
  let key: (name: string) => string;
  const order = (answers: Form = {}): Form => ({
    name: 'mine',
    namespace: 'web',
    tool: 'found',
    found: hub,
    ...answers,
  });
  const asksFor = async (form: Form) => {
    const asked = await MCP_SERVERS.ask({ programs: null, services: [] });
    const all = { ...blankForm(asked), ...form };
    const fields = [...asked.fields, ...(asked.more?.(all) ?? [])];
    const context = { others: [], before: null };
    return { fields, all, problems: problemsIn({ fields }, 40, all, context) };
  };

  beforeEach(() => {
    [hub] = read(HUB);
    key = name => answerKey(hub, hub.settings.find(s => s.name === name)!);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks to pick one, then for what that one needs', async () => {
    expect((await asksFor(order({ found: null }))).problems).toEqual({ found: 'Pick one.' });
    const { fields, problems } = await asksFor(order());
    expect(problems).toEqual({ [key('HUB_TOKEN')]: 'This field is required.' });
    const labels = fields.slice(-3).map(f => f.label);
    expect(labels).toEqual(['Hub token', 'Backup key', 'Show 2 more settings']);
    const more = await asksFor(order({ [`more:${hub.id}`]: true }));
    expect(more.fields.slice(-2).map(f => f.label)).toEqual(['Hub API URL', 'Mode']);
  });

  it('keeps keys in a Secret and never shows them', async () => {
    const form = order({ [key('HUB_TOKEN')]: ' made-up ' });
    const { fields, all } = await asksFor(form);
    const facts = factsOf({ fields }, all);
    expect(facts).toContainEqual({ k: 'Hub token', v: 'Filled in' });
    expect(JSON.stringify(facts)).not.toMatch(/made-up|more settings/);
    const [server, policy, secret] = previewOf(MCP_SERVERS, form) as any[];
    expect(server.spec).toMatchObject({
      image: 'ghcr.io/makers/hub:1.2.3',
      transport: 'stdio',
      env: [{ name: 'MODE', value: 'read' }],
      secrets: [{ name: 'mine-key', key: 'HUB_TOKEN', targetEnvName: 'HUB_TOKEN' }],
    });
    expect(policy).toMatchObject({ kind: 'NetworkPolicy', spec: { policyTypes: ['Ingress'] } });
    expect(secret.stringData).toEqual({ HUB_TOKEN: '(not shown)' });
    expect(JSON.stringify([server, policy, secret])).not.toContain('made-up');
    expect(MCP_SERVERS.along!(form)[1].stringData).toEqual({ HUB_TOKEN: 'made-up' });
  });

  it('never hands what was typed in for one tool to another', () => {
    const [other] = read({ ...HUB, name: 'io.github.stacklok/other' });
    const [server] = previewOf(MCP_SERVERS, order({ [key('HUB_TOKEN')]: 'x', found: other }));
    expect((server as any).spec.secrets).toBeUndefined();
  });

  it('does not use a setting that was hidden again', () => {
    const typed = { [key('MODE')]: 'write' };
    const mode = (form: Form) => (previewOf(MCP_SERVERS, form)[0] as any).spec.env[0].value;
    expect(mode(order({ ...typed, [`more:${hub.id}`]: true }))).toBe('write');
    expect(mode(order(typed))).toBe('read');
  });

  it('is told by its name afterwards, and its image can be changed', async () => {
    const object: any = objectOf(MCP_SERVERS, order(), 'admin');
    const [placed] = ordersOf(MCP_SERVERS, [object], { programs: null, services: [] });
    expect(placed.detail).toBe('HUB');
    expect(isPrivate(object)).toBe(true);
    const form = formOf(placed);
    expect(form).toMatchObject({ tool: 'found', image: 'ghcr.io/makers/hub:1.2.3' });
    const asked = await MCP_SERVERS.ask({ programs: null, services: [] }, placed);
    const context = { others: [], before: form };
    expect(problemsIn(asked, 40, form, context)).toEqual({});
    expect(asked.more!(form)).toEqual([]);
    MCP_SERVERS.change(object, { ...form, image: 'ghcr.io/makers/hub:2.0.0' }, form);
    expect(object.spec.image).toBe('ghcr.io/makers/hub:2.0.0');
  });
});

it('makes the names of settings readable', () => {
  expect(readableName('GITHUB_PERSONAL_ACCESS_TOKEN')).toBe('GitHub personal access token');
  expect(readableName('ES_URL')).toBe('Es URL');
});
