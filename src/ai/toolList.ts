/**
 * Tools somebody else keeps a list of, to pick from when ordering an MCP server.
 *
 * ToolHive, which runs what is ordered here, keeps one that says for each tool
 * which image it is and what settings it needs. It is read in the browser when
 * somebody looks for a tool, so nothing about it is on the cluster. What is in it
 * comes from outside: only what looks as it should is used.
 */
import { Field, Form, LookupItem } from '../clouds/types';

const LIST =
  'https://raw.githubusercontent.com/stacklok/toolhive-catalog/main/pkg/catalog/toolhive/data/registry-upstream.json';
const PATIENCE = 30000;

/** Of no use on a cluster. */
const NOT_HERE = [
  // Work on files of somebody's own computer.
  'filesystem',
  'git',
  'sqlite',
  'snyk',
  // Signs in to servers with a key file.
  'linux-mcp-server',
  // Needs rights on the cluster nobody gives it.
  'kyverno',
  // Forgets everything when it restarts.
  'memory',
  // Only there to try out MCP itself.
  'everything',
];

export interface Setting {
  name: string;
  what: string;
  isNeeded: boolean;
  isSecret: boolean;
  /** What it is set to when nobody says otherwise. */
  usual: string;
}

/** A tool as the list has it. */
export interface ListedTool extends LookupItem {
  image: string;
  /** What it listens on. Left out for one that talks over its own input and output. */
  port?: number;
  args: string[];
  settings: Setting[];
}

const IMAGE = /^[a-z0-9][\w.-]*(:\d+)?(\/[\w.-]+)+(:[\w.-]+)?(@sha256:[a-f0-9]{64})?$/i;
const VARIABLE = /^[A-Za-z_]\w*$/;

/** An image without its version, to tell whether two are the same program. */
export const programOf = (image: string) => image.replace(/@.*$/, '').replace(/:[^/:]*$/, '');

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(each => typeof each === 'string') : [];

/** What ToolHive adds to an entry: how to start it, who keeps it, what it can do. */
const addedTo = (entry: any): any => {
  const groups = Object.values(
    entry._meta?.['io.modelcontextprotocol.registry/publisher-provided'] ?? {}
  );
  return groups.flatMap(group => Object.values((group as object) ?? {}))[0] ?? {};
};

function toolFrom(entry: any): ListedTool | null {
  const name = textOf(entry?.name);
  const parcel = Array.isArray(entry?.packages)
    ? entry.packages.find((p: any) => p?.registryType === 'oci')
    : undefined;
  const image = textOf(parcel?.identifier);
  if (!name || !IMAGE.test(image) || NOT_HERE.includes(name.split('/').pop()!)) {
    return null;
  }
  const isHttp = parcel.transport?.type === 'streamable-http';
  const port = isHttp ? Number(/:(\d+)/.exec(textOf(parcel.transport.url))?.[1]) : undefined;
  if ((!isHttp && parcel.transport?.type !== 'stdio') || (isHttp && !port)) {
    return null;
  }
  const added = addedTo(entry);
  // Those that want their key among these would have it readable by everybody.
  if (parcel.packageArguments?.length && !added.args) {
    return null;
  }
  const source = textOf(entry.repository?.url);
  return {
    id: name,
    label: textOf(entry.title) || name,
    detail: textOf(entry.description),
    from: `${added.tier === 'Official' ? 'Official' : 'Community'}, ${programOf(image)}`,
    link: /^https:\/\//.test(source) ? source : undefined,
    can: textsOf(added.tools),
    words: textsOf(added.tags),
    image,
    port,
    args: textsOf(added.args),
    settings: (Array.isArray(parcel.environmentVariables) ? parcel.environmentVariables : [])
      .filter((v: any) => VARIABLE.test(textOf(v?.name)))
      .map((v: any) => ({
        name: v.name,
        what: textOf(v.description),
        isNeeded: v.isRequired === true,
        isSecret: v.isSecret === true,
        usual: textOf(v.default),
      })),
  };
}

/** Everything in the list that can run here, without the programs in `have`. */
export const toolsFrom = (list: any, have: string[]): ListedTool[] =>
  (Array.isArray(list?.data?.servers) ? list.data.servers : [])
    .map((entry: any) => toolFrom(entry?.server ?? entry))
    .filter((t: ListedTool | null): t is ListedTool => !!t && !have.includes(programOf(t.image)))
    .sort((a: ListedTool, b: ListedTool) => a.label.localeCompare(b.label));

let kept: Promise<any> | null = null;

/** Read once, and again only if that failed. */
export async function findTools(have: string[]): Promise<ListedTool[]> {
  kept ??= (async () => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PATIENCE);
    try {
      const answer = await fetch(LIST, { signal: stop.signal, referrerPolicy: 'no-referrer' });
      if (!answer.ok) {
        throw new Error(`The list answered ${answer.status}.`);
      }
      return await answer.json();
    } finally {
      clearTimeout(timer);
    }
  })();
  try {
    const tools = toolsFrom(await kept, have);
    if (!tools.length) {
      throw new Error('There is nothing in the list.');
    }
    return tools;
  } catch (err) {
    kept = null;
    throw err;
  }
}

const AS_IS = 'API AWS DB GitHub HTTP ID MCP MongoDB MySQL SonarQube SSL TLS URI URL'.split(' ');

/** GITHUB_TOKEN as "GitHub token". */
export const readableName = (variable: string) => {
  const words = variable
    .split('_')
    .filter(Boolean)
    .map(
      word => AS_IS.find(known => known.toLowerCase() === word.toLowerCase()) ?? word.toLowerCase()
    )
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** With the tool in it, so a key typed in for one is never handed to another. */
export const answerKey = (tool: ListedTool, setting: Setting) => `set:${tool.id}:${setting.name}`;
const moreKey = (tool: ListedTool) => `more:${tool.id}`;

/** A key is asked for even when the list calls it optional: often it is not. */
const isAsked = (tool: ListedTool, setting: Setting, form: Form) =>
  setting.isNeeded || setting.isSecret || !!form[moreKey(tool)];

/** The questions a tool comes with. */
export function questionsOf(tool: ListedTool, form: Form): Field[] {
  const question = (setting: Setting): Field => ({
    type: 'text',
    key: answerKey(tool, setting),
    label: readableName(setting.name),
    hint: setting.what || setting.name,
    placeholder: setting.usual,
    secret: setting.isSecret,
    optional: !setting.isNeeded || !!setting.usual,
  });
  const first = tool.settings.filter(s => s.isNeeded || s.isSecret);
  const others = tool.settings.filter(s => !first.includes(s));
  return [
    ...first.map(question),
    ...(others.length
      ? [
          {
            type: 'switch' as const,
            key: moreKey(tool),
            label:
              others.length === 1 ? 'Show 1 more setting' : `Show ${others.length} more settings`,
            hint: 'It can do without them.',
            isView: true,
          },
        ]
      : []),
    ...others.filter(s => isAsked(tool, s, form)).map(question),
  ];
}

/** What to start it with, and whether each is a secret. */
export const answersOf = (tool: ListedTool, form: Form) =>
  tool.settings
    .map(setting => {
      const typed = isAsked(tool, setting, form) ? textOf(form[answerKey(tool, setting)]) : '';
      return { ...setting, value: typed || (setting.isSecret ? '' : setting.usual) };
    })
    .filter(({ value }) => value);
