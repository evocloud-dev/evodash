/**
 * MCP servers: tools an AI assistant can use.
 *
 * An order is one MCPServer. ToolHive runs the image it names, puts an address in
 * front of it and speaks MCP there. To offer another one: add it to TOOLS.
 */
import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/lib/k8s/crd';
import { Form } from '../clouds/types';
import { findNamespaces } from '../k8s/room';
import { waitingFor } from '../k8s/serviceOrders';
import { Checked } from '../k8s/servicePrograms';
import { listed, namespaceField, PICK_ONE, picked } from '../middleware/shared';
import { Middleware } from '../middleware/types';
import { KubeObject } from '../services/types';
import { whyStopped } from './models';
import { meta } from './shared';
import { answersOf, findTools, ListedTool, programOf, questionsOf } from './toolList';

const ID = 'mcp-servers';
const BASE = '/apis/toolhive.stacklok.dev/v1beta1';
const TOOL = 'evocloud.dev/tool';
/** What one from the list is called there. */
const TOOL_NAME = 'evocloud.dev/tool-name';

export const McpServer = makeCustomResourceClass({
  apiInfo: [{ group: 'toolhive.stacklok.dev', version: 'v1beta1' }],
  kind: 'MCPServer',
  pluralName: 'mcpservers',
  singularName: 'mcpserver',
  isNamespaced: true,
});

// As EvoCloud installs it, kubeapp-toolhive_mcp in evocloud-paas.
const CHARTS = 'oci://ghcr.io/stacklok/toolhive';

const NEEDS: Checked = {
  id: ID,
  name: 'MCP Servers',
  path: `${BASE}/mcpservers`,
  program: {
    name: 'ToolHive',
    docs: 'https://docs.stacklok.com/toolhive/guides-k8s/',
    image: /(^|\/)toolhive\/operator([:@]|$)/,
    serves: () => () => true,
    first: [
      {
        name: 'toolhive-operator-crds',
        namespace: 'toolhive-system',
        url: `${CHARTS}/toolhive-operator-crds`,
        version: '0.67.*',
        values: { crds: { keep: false } },
      },
    ],
    chart: {
      name: 'toolhive-operator',
      namespace: 'toolhive-system',
      url: `${CHARTS}/toolhive-operator`,
      version: '0.67.*',
      values: { operator: { features: { experimental: false } } },
    },
  },
};

interface Tool {
  id: string;
  name: string;
  what: string;
  image: string;
  /** What it listens on. Left out for one that talks over its own input and output. */
  port?: number;
  args?: string[];
  /** It can see things not everybody in the cluster may see. */
  isPrivate?: boolean;
  /** It opens addresses it is given, and must not get to those inside. */
  isOutsideOnly?: boolean;
  /** In MB. */
  memory?: number;
  /** What else goes into its settings. */
  spec?: (form: Form) => Record<string, unknown>;
  notes: string[];
}

const databaseIn = (form: Form) => {
  const [, namespace = '', name = ''] = String(form.database ?? '').split('/');
  return { namespace, name };
};

const readerOf = (name: string) => `${name}-reader`;

export const TOOLS: Tool[] = [
  {
    id: 'web-pages',
    name: 'Web pages',
    what: 'Reads a page on the internet.',
    image: 'ghcr.io/stackloklabs/gofetch/server:2.0.1',
    port: 8080,
    isOutsideOnly: true,
    notes: [
      'It is kept from opening addresses inside your network, if the network of this cluster can do that.',
    ],
  },
  {
    id: 'code-docs',
    name: 'Programming guides',
    what: 'Looks up how to use a library, as it is today.',
    image: 'ghcr.io/stacklok/dockyard/npx/context7:4.9.15',
    memory: 512,
    notes: ['What the assistant looks up is sent to context7.com.'],
  },
  {
    id: 'vulnerabilities',
    name: 'Known security holes',
    what: 'Tells whether a version of a package is safe.',
    image: 'ghcr.io/stackloklabs/osv-mcp/server:0.2.1',
    port: 8080,
    notes: ['The names of the packages it looks up are sent to osv.dev.'],
  },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    what: 'Reads a database you ordered.',
    image: 'us-central1-docker.pkg.dev/database-toolbox/toolbox/toolbox:1.21.0',
    port: 5000,
    args: ['--address=0.0.0.0', '--prebuilt=postgres'],
    memory: 512,
    isPrivate: true,
    spec: form => {
      const { namespace, name } = databaseIn(form);
      const login = `${name}-app`;
      return {
        env: [
          { name: 'POSTGRES_HOST', value: `${name}-rw.${namespace}.svc` },
          { name: 'POSTGRES_PORT', value: '5432' },
          { name: 'POSTGRES_QUERY_PARAMS', value: 'default_transaction_read_only=on' },
        ],
        secrets: [
          { name: login, key: 'dbname', targetEnvName: 'POSTGRES_DATABASE' },
          { name: login, key: 'username', targetEnvName: 'POSTGRES_USER' },
          { name: login, key: 'password', targetEnvName: 'POSTGRES_PASSWORD' },
        ],
      };
    },
    notes: [
      'It sees everything in that database.',
      'It is set to only read. That stops mistakes, but not somebody who sets out to get around it.',
    ],
  },
  {
    id: 'kubernetes',
    name: 'This cluster',
    what: 'Sees what runs in one namespace, and changes nothing.',
    image: 'ghcr.io/stackloklabs/mkp/server:0.5.1',
    port: 8080,
    args: ['--read-write=false'],
    isPrivate: true,
    spec: form => ({ serviceAccount: readerOf(form.name) }),
    notes: ['It sees the apps in its namespace and what they log, but no Secrets.'],
  },
];

const OTHER = 'other';
const FOUND = 'found';
const isOther = (form: Form) => form.tool === OTHER;
const isFound = (form: Form) => form.tool === FOUND;
const foundIn = (form: Form): ListedTool | null => (isFound(form) && form.found) || null;
const toolOf = (form: Form) => TOOLS.find(t => t.id === form.tool);
const usesDatabase = (form: Form) => form.tool === 'postgresql';

const words = (text: unknown) =>
  String(text ?? '')
    .split(/\s+/)
    .filter(Boolean);
const text = (value: unknown) => String(value ?? '').trim();

/** Its keys: what it reads each from, and what each is called in the Secret. */
function keysOf(form: Form): { variable: string; key: string; value: string }[] {
  const found = foundIn(form);
  if (found) {
    return answersOf(found, form)
      .filter(s => s.isSecret)
      .map(({ name, value }) => ({ variable: name, key: name, value }));
  }
  return isOther(form) && text(form.keyName)
    ? [{ variable: text(form.keyName), key: 'key', value: text(form.keyValue) }]
    : [];
}

function specOf(form: Form) {
  const tool = toolOf(form);
  const found = foundIn(form);
  const known = tool ?? found;
  const port = known ? known.port : form.speaks === 'http' ? Number(form.port) : undefined;
  const args = known ? known.args ?? [] : words(form.args);
  const env = found ? answersOf(found, form).filter(s => !s.isSecret) : [];
  const keys = keysOf(form);
  return {
    image: known ? known.image : text(form.image),
    ...(port ? { transport: 'streamable-http', mcpPort: port } : { transport: 'stdio' }),
    proxyPort: 8080,
    ...(args.length && { args }),
    ...(env.length && { env: env.map(({ name, value }) => ({ name, value })) }),
    ...(keys.length && {
      secrets: keys.map(({ variable, key }) => ({
        name: `${form.name}-key`,
        key,
        targetEnvName: variable,
      })),
    }),
    ...tool?.spec?.(form),
    resources: {
      requests: { cpu: '50m', memory: '64Mi' },
      limits: { cpu: '500m', memory: `${tool ? tool.memory ?? 256 : found ? 1024 : 512}Mi` },
    },
  };
}

/** All but private networks, and where clouds hand out their secrets. */
const OUTSIDE = [
  {
    cidr: '0.0.0.0/0',
    except: ['10.0.0.0/8', '100.64.0.0/10', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16'],
  },
  { cidr: '::/0', except: ['fc00::/7', 'fe80::/10'] },
];

/** What goes with one that could see more than everybody may. */
function guardsOf(form: Form, namespace: string): KubeObject[] {
  const tool = toolOf(form);
  const at = (name: string) => ({ name, namespace });
  return [
    // One from the list may hold keys, or reach what others may not.
    ...(tool?.isPrivate || isFound(form)
      ? [
          {
            apiVersion: 'networking.k8s.io/v1',
            kind: 'NetworkPolicy',
            metadata: at(`${form.name}-only-here`),
            spec: {
              podSelector: { matchLabels: { 'toolhive-name': form.name } },
              policyTypes: ['Ingress'],
              ingress: [{ from: [{ podSelector: {} }] }],
            },
          },
        ]
      : []),
    ...(tool?.isOutsideOnly
      ? [
          {
            apiVersion: 'networking.k8s.io/v1',
            kind: 'NetworkPolicy',
            metadata: at(`${form.name}-only-outside`),
            spec: {
              // Only the tool itself: what ToolHive puts in front has to reach the cluster.
              podSelector: {
                matchLabels: { 'toolhive-name': form.name },
                matchExpressions: [{ key: 'toolhive-basename', operator: 'Exists' }],
              },
              policyTypes: ['Egress'],
              egress: [
                { to: OUTSIDE.map(ipBlock => ({ ipBlock })) },
                {
                  ports: ['UDP', 'TCP'].map(protocol => ({ protocol, port: 53 })),
                },
              ],
            },
          },
        ]
      : []),
    ...(tool?.id === 'kubernetes'
      ? [
          { apiVersion: 'v1', kind: 'ServiceAccount', metadata: at(readerOf(form.name)) },
          {
            apiVersion: 'rbac.authorization.k8s.io/v1',
            kind: 'RoleBinding',
            metadata: at(readerOf(form.name)),
            // Comes with every cluster. It leaves out Secrets.
            roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'view' },
            subjects: [{ kind: 'ServiceAccount', ...at(readerOf(form.name)) }],
          },
        ]
      : []),
  ];
}

const namespaceOf = (form: Form) =>
  usesDatabase(form) ? databaseIn(form).namespace : form.namespace;

/** Only apps in its own namespace may reach it. */
export const isPrivate = (object: any) =>
  !!toolIn(object)?.isPrivate || object.metadata.annotations?.[TOOL] === FOUND;

/** Which of ours it is, if any. */
export const toolIn = (object: any): Tool | undefined =>
  TOOLS.find(t => t.id === object.metadata.annotations?.[TOOL]);

export const MCP_SERVERS: Middleware = {
  id: ID,
  name: 'MCP Server',
  needs: NEEDS,
  api: { group: 'toolhive.stacklok.dev', base: BASE, plural: 'mcpservers' },
  // Room for what ToolHive puts around it in the names of its own things.
  longest: 40,

  ask: async ({ services }, order) => {
    const namespaces = await findNamespaces();
    const databases = (services ?? [])
      .filter(s => s.service.id === 'postgresql')
      .map(s => ({ value: s.key, label: `${s.name}, in ${s.namespace}` }));
    return {
      fields: [
        {
          type: 'choice',
          key: 'tool',
          label: 'What the assistant can do with it',
          cards: true,
          choices: [
            ...TOOLS.map(({ id, name, what }) => ({ value: id, label: name, detail: what })),
            { value: FOUND, label: 'Find more tools', detail: 'Search the list ToolHive keeps.' },
            { value: OTHER, label: 'Something else', detail: 'Any MCP server that has an image.' },
          ],
        },
        ...(order
          ? []
          : [
              {
                type: 'lookup' as const,
                key: 'found',
                label: 'Which tool',
                placeholder: 'GitHub, database, search the web',
                hint: 'EvoCloud did not check these. Only use one from somebody you trust.',
                failed:
                  'The list could not be read. It is on the internet, so this needs a connection. You can still pick one of the tools above.',
                load: () => findTools(TOOLS.map(t => programOf(t.image))),
                when: isFound,
              },
              {
                ...namespaceField(namespaces, 'Where it runs.'),
                when: (form: Form) => !usesDatabase(form),
              },
              {
                type: 'choice' as const,
                key: 'database',
                label: 'Database',
                hint: 'One you ordered on PaaS Services. It runs in the same namespace.',
                start: databases.length === 1 ? databases[0].value : '',
                choices: [...(databases.length === 1 ? [] : [PICK_ONE]), ...databases],
                when: usesDatabase,
                problem: (value: string) =>
                  databases.length
                    ? picked(value)
                    : 'There is none yet. Order PostgreSQL on PaaS Services first.',
              },
            ]),
        {
          type: 'text',
          key: 'image',
          label: 'Image',
          placeholder: 'ghcr.io/github/github-mcp-server:v2.4.1',
          hint: 'It runs in your cluster, so only use one from somebody you trust.',
          when: form => isOther(form) || (isFound(form) && !!order),
          editable: true,
          problem: value => (/\s/.test(value.trim()) ? 'An image has no spaces in it.' : null),
        },
        {
          type: 'choice',
          key: 'speaks',
          label: 'How it talks',
          when: isOther,
          choices: [
            { value: 'stdio', label: 'Over its own input and output', detail: 'stdio' },
            { value: 'http', label: 'Over the network', detail: 'Streamable HTTP' },
          ],
          cards: true,
          hint: 'Its own page says which. Most use the first.',
        },
        {
          type: 'number',
          key: 'port',
          label: 'Port it listens on',
          start: 8080,
          min: 1,
          max: 65535,
          when: form => isOther(form) && form.speaks === 'http',
        },
        {
          type: 'text',
          key: 'args',
          label: 'What to start it with',
          optional: true,
          start: '',
          placeholder: 'stdio --read-only',
          hint: 'Words with a space between them, if its page asks for any.',
          when: form => isOther(form) || (isFound(form) && !!order),
          editable: true,
        },
        {
          type: 'text',
          key: 'keyName',
          label: 'Name of its key',
          optional: true,
          start: '',
          placeholder: 'GITHUB_PERSONAL_ACCESS_TOKEN',
          hint: 'The setting it reads its key or token from, if it needs one.',
          when: form => isOther(form) && !order,
          problem: value =>
            !value.trim() || /^[A-Za-z_]\w*$/.test(value.trim())
              ? null
              : 'Use only letters, numbers and _.',
        },
        {
          type: 'text',
          key: 'keyValue',
          label: 'The key itself',
          secret: true,
          start: '',
          hint: 'Kept in a Secret. Everybody who can reach this server uses it, so give it as few rights as you can.',
          when: form => isOther(form) && !order && !!text(form.keyName),
        },
      ],
      more: form => {
        const found = foundIn(form);
        return found && !order ? questionsOf(found, form) : [];
      },
      notes: form => {
        const tool = toolOf(form);
        return [
          ...(tool?.notes ?? []),
          ...(foundIn(form)?.settings.some(s => s.isSecret)
            ? [
                'Its keys are kept in a Secret. Everybody who can reach this server uses them, so give them as few rights as you can.',
              ]
            : []),
          tool?.isPrivate || isFound(form)
            ? 'Apps need no key to use it. Only those in the same namespace can reach it, if the network of this cluster can keep others out.'
            : 'Every app in the cluster can use it, without a key.',
          ...(order ? ['It restarts when its settings change.'] : []),
        ];
      },
    };
  },

  namespaceOf,
  object: form => ({
    apiVersion: 'toolhive.stacklok.dev/v1beta1',
    kind: 'MCPServer',
    metadata: {
      annotations: {
        [TOOL]: form.tool,
        ...(foundIn(form) && { [TOOL_NAME]: foundIn(form)!.label }),
      },
    },
    spec: specOf(form),
  }),
  along: (form, before) =>
    before
      ? []
      : [
          ...guardsOf(form, namespaceOf(form)),
          ...(keysOf(form).length
            ? [
                {
                  apiVersion: 'v1',
                  kind: 'Secret',
                  metadata: meta(form, '-key'),
                  type: 'Opaque',
                  stringData: Object.fromEntries(
                    keysOf(form).map(({ key, value }) => [key, value])
                  ),
                },
              ]
            : []),
        ],
  change: (object, form, before) => {
    if (form.image !== before.image) {
      object.spec.image = text(form.image);
    }
    if (form.args !== before.args) {
      delete object.spec.args;
      if (words(form.args).length) {
        object.spec.args = words(form.args);
      }
    }
  },
  read: object => ({
    tool: toolIn(object)?.id ?? (object.metadata.annotations?.[TOOL] === FOUND ? FOUND : OTHER),
    ...(!toolIn(object) && {
      image: object.spec.image,
      speaks: object.spec.transport === 'stdio' ? 'stdio' : 'http',
      port: object.spec.mcpPort ?? 8080,
      args: (object.spec.args ?? []).join(' '),
    }),
  }),
  describe: object => {
    const { phase, message } = object.status ?? {};
    return {
      detail: toolIn(object)?.name ?? object.metadata.annotations?.[TOOL_NAME] ?? object.spec.image,
      state:
        phase === 'Ready'
          ? { state: 'ready', label: 'Ready' }
          : phase === 'Failed'
          ? { state: 'failed', label: 'Not working', message }
          : phase === 'Stopped'
          ? { state: 'suspended', label: 'Switched off' }
          : { state: 'reconciling', label: 'Starting', message },
    };
  },
  whyNotYet: async ({ namespace, object }) => {
    const pods =
      (await listed(
        `/api/v1/namespaces/${namespace}/pods?labelSelector=${encodeURIComponent(
          `toolhive-name=${object.metadata.name}`
        )}`
      )) ?? [];
    return whyStopped(pods) ?? waitingFor(pods);
  },
  deleting: ({ object }) =>
    toolIn(object)?.id === 'postgresql'
      ? 'Assistants can no longer use it. The database and what is in it stay.'
      : 'Assistants can no longer use it.',
};
