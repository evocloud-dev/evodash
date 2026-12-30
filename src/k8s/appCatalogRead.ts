/**
 * How a folder of github.com/evocloud-dev/evocloud-saas becomes an app in the
 * SaaS Marketplace.
 *
 * Used twice: by scripts/app-catalog.mjs, for the list that comes with the
 * plugin, and by liveCatalog.ts, for what changed since. The script runs this
 * file with Node as it is, so it may not import any other of ours.
 */
import yaml from 'js-yaml';

export interface AppPart {
  name: string;
  what: string;
}

export interface CatalogApp {
  id: string;
  /** Its folder in evocloud-saas. */
  path: string;
  /** What git calls its top folder as it was read. Another one means it changed. */
  tree: string;
  name: string;
  description: string;
  version: string | null;
  website: string | null;
  source: string | null;
  categories: string[];
  /** What gets installed: the app, its database, its storage. */
  parts: AppPart[];
  needs: string[];
  /** Its default settings carry passwords anyone can read. */
  knownPasswords: boolean;
  /** Images it runs, without registry or tag: `library/ghost`. */
  images: string[];
  /** SVG source. */
  logo: string | null;
}

export interface Catalog {
  /** The commit of evocloud-saas it was read from, and the day of that. */
  commit: string;
  updated: string;
  apps: CatalogApp[];
}

/**
 * Categories for apps whose folder has no catalog.yaml to say so. The names are
 * those of evocloud-saas/categories.yaml, plus "Media" and "IT Operations" for
 * the apps none of those fit. A catalog.yaml wins over this list, so an entry
 * here can go once its app has one.
 */
const CATEGORIES: Record<string, string[]> = {
  OpnForm: ['Collaboration Tools'],
  affine: ['Collaboration Tools', 'Document Management'],
  appwrite: ['Coding/IDEs'],
  authentik: ['IT Operations'],
  bentopdf: ['Document Management'],
  bookorbit: ['Media'],
  castopod: ['Media'],
  discourse: ['Collaboration Tools', 'Social Media'],
  docs: ['Collaboration Tools', 'Document Management'],
  documenso: ['Document Management'],
  drawio: ['Collaboration Tools'],
  drupal: ['CMS/DXP'],
  erpnext: ['ERP/CRM'],
  farmos: ['ERP/CRM'],
  fleetbase: ['ERP/CRM'],
  forgejo: ['Coding/IDEs'],
  ghost: ['CMS/DXP'],
  gitea: ['Coding/IDEs'],
  grav: ['CMS/DXP'],
  heimdall: ['IT Operations'],
  hievents: ['E-Commerce', 'Calendar/Scheduling'],
  hoppscotch: ['Coding/IDEs'],
  humhub: ['Social Media', 'Collaboration Tools'],
  immich: ['Media'],
  invoiceninja: ['ERP/CRM'],
  'jitsi-scaler': ['Collaboration Tools'],
  jupyterhub: ['Coding/IDEs', 'Business Intelligence'],
  langflow: ['Workflow Automation'],
  limesurvey: ['Analytics'],
  listmonk: ['ERP/CRM'],
  mastodon: ['Social Media'],
  matomo: ['Analytics'],
  mattermost: ['Collaboration Tools'],
  meet: ['Collaboration Tools'],
  metabase: ['Business Intelligence'],
  middleware: ['Analytics', 'Coding/IDEs'],
  moodle: ['CMS/DXP'],
  n8n: ['Workflow Automation'],
  netbox: ['IT Operations'],
  nextcloud: ['Collaboration Tools', 'Document Management'],
  'nexus-oss': ['Coding/IDEs'],
  nocodb: ['Workflow Automation'],
  ntfy: ['IT Operations'],
  opencloud: ['Collaboration Tools', 'Document Management'],
  opencut: ['Media'],
  openhab: ['Workflow Automation'],
  openproject: ['Project Management'],
  opensign: ['Document Management'],
  paperless: ['Document Management'],
  papra: ['Document Management'],
  peertube: ['Media'],
  pimcore: ['CMS/DXP', 'E-Commerce'],
  'plane-enterprise': ['Project Management'],
  'reactive-resume': ['Document Management'],
  readeck: ['Document Management'],
  saleor: ['E-Commerce'],
  'seafile-cluster': ['Document Management'],
  semaphore: ['IT Operations'],
  'shlink-backend': ['Analytics'],
  siyuan: ['Document Management'],
  snipeit: ['IT Operations'],
  sonarqube: ['Coding/IDEs'],
  strapi: ['CMS/DXP'],
  traccar: ['ERP/CRM'],
  transmute: ['Media'],
  tududi: ['Project Management'],
  'twenty-crm': ['ERP/CRM'],
  typo3: ['CMS/DXP'],
  'uptime-kuma': ['IT Operations'],
  wordpress: ['CMS/DXP'],
  xyops: ['IT Operations', 'Workflow Automation'],
};

/**
 * Programs an app brings along rather than is. Finding one of these on a
 * cluster says nothing about which app is there.
 */
const SUPPORTING = new RegExp(
  '(^|/)(' +
    [
      'postgres\\S*|postgis|pgvector|spilo\\S*|mysql\\S*|mariadb\\S*|percona\\S*|mongo\\w*|clickhouse\\S*',
      'redis\\S*|valkey\\S*|dragonfly|memcached|rabbitmq|nats|socketcluster|mercure|soketi',
      'elasticsearch|opensearch|solr|meilisearch|typesense',
      'minio\\S*|mc|keycloak|oauth2-proxy|coturn|haproxy|nginx\\S*|httpd|caddy|traefik|envoy',
      'busybox|debian|ubuntu|alpine|curl\\S*|kubectl|openssl|k8s|os-shell|git|node|python|php',
      'chrome\\S*|chromium|browserless|gotenberg|tika\\S*|livekit\\S*|temporal\\S*|geoipupdate',
      'mailpit|mailhog|inbucket|base-notebook|simple-file-upload|kokoro\\S*|docspecio/api|\\S*exporter',
    ].join('|') +
    ')$'
);

const plain = (markdown: string): string =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** What is under a `## Heading`, up to the next one. */
function section(readme: string, heading: string): string {
  const from = readme.search(new RegExp(`^## ${heading}\\s*$`, 'm'));
  if (from < 0) return '';
  const rest = readme.slice(readme.indexOf('\n', from) + 1);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

const bullets = (block: string): string[] => block.split('\n').filter(line => /^[-*] /.test(line));

/** `- **Version:** 1.2` and `- **Version**: 1.2` alike. */
function fact(info: string, label: string): string {
  const line = bullets(info).find(l => l.toLowerCase().includes(`**${label.toLowerCase()}`));
  return line?.replace(/^[-*]\s+\*\*[^*]+\*\*:?\s*/, '').trim() ?? '';
}

const firstUrl = (value: string): string | null => value.match(/https?:\/\/[^\s)\]]+/)?.[0] ?? null;

/** `docker.io/ghost:6@sha256:…` as `library/ghost`: no registry, tag or digest. */
function imageRepository(image: string): string {
  const parts = image
    .replace(/@.*$/, '')
    .replace(/:[^/:]*$/, '')
    .split('/');
  if (parts.length > 1 && /[.:]|^localhost$/.test(parts[0])) parts.shift();
  return parts.length === 1 ? `library/${parts[0]}` : parts.join('/');
}

function imagesOf(info: string, values: string): string[] {
  const found: string[] = [];
  const looksLikeOne = (s: string) => /^[a-z0-9][\w.:/@-]*$/.test(s) && /[/:]/.test(s);
  const base = info.slice(Math.max(0, info.search(/\*\*Container/)));
  for (const [, quoted] of base.matchAll(/`([^`\s]+)`/g)) {
    if (looksLikeOne(quoted)) found.push(quoted);
  }
  for (const [, repository] of values.matchAll(/repository:\s*"([^"]+)"/g)) {
    if (looksLikeOne(repository)) found.push(repository);
  }
  return [...new Set(found.map(imageRepository))].filter(image => !SUPPORTING.test(image));
}

/**
 * The app's version. Null when all there is to go by is "latest": that is not a
 * version, and the module's own number would be taken for the app's.
 */
function versionOf(info: string, values: string): string | null {
  const said = plain(fact(info, 'Version'));
  // farmOS: "latest (Chart 10.0.1)".
  if (said.startsWith('latest')) return null;
  // "1.0.2 (App: v1.36.3)" and "WxT 6.1.4".
  const found =
    said.match(/App:\s*([^\s)]+)/)?.[1] ?? said.split(/[\s(]+/).find(word => /^v?\d/.test(word));
  // A README with no facts at all: the first image in the settings is the app's.
  const tag = info ? undefined : values.match(/tag:\s*"(\d[^"@]*)/)?.[1];
  return (found ?? tag)?.replace(/^v(?=\d)/, '') ?? null;
}

/** What it is made of. Some parts are explained by a list under them. */
function partsOf(components: string): AppPart[] {
  const parts: AppPart[] = [];
  for (const line of components.split('\n')) {
    const part = line.match(/^[-*]\s+\*\*(.+?)\*\*:?\s*(.*)$/);
    if (part) {
      const name = plain(part[1]).replace(/\s*\([^)]*\)\s*:?$|:$/g, '');
      parts.push({ name, what: plain(part[2]) });
    } else if (/^\s+[-*] /.test(line) && parts.length) {
      const last = parts[parts.length - 1];
      last.what = [last.what, plain(line.replace(/^\s+[-*] /, ''))].filter(Boolean).join(' ');
    }
  }
  return parts;
}

/** A folder's name goes into a command people copy, so only plain ones. */
const FOLDER = /^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)?$/;

/** The folders with a module in them, at the top or one down, from every file there is. */
export function modulesIn(files: string[]): string[] {
  const marker = '/timoni.cue';
  const all = files
    .filter(file => file.endsWith(marker))
    .map(file => file.slice(0, -marker.length))
    .filter(folder => FOLDER.test(folder));
  return all.filter(folder => !all.includes(folder.split('/')[0]) || !folder.includes('/')).sort();
}

/** The folder an app is in: its module's own, or the one around that. */
export const topOf = (path: string) => path.split('/')[0];

/** What is read of a folder, of the files it has. */
export interface AppFiles {
  readme: string;
  values: string;
  card: string;
  logo: string;
}

/** Which files those are. */
export function filesOf(path: string, files: string[]): Partial<AppFiles> {
  const own = files.filter(
    f => f.startsWith(`${path}/`) && !f.slice(path.length + 1).includes('/')
  );
  const called = (name: string) => own.find(f => f === `${path}/${name}`);
  return {
    readme: called('README.md'),
    values: called('values.cue'),
    card: called('catalog.yaml'),
    // As evocloud.dev finds it: beside the module, or in the folder around it.
    logo:
      [topOf(path), path]
        .flatMap(folder => [`${folder}/logo.svg`, `${folder}/icon.svg`])
        .find(f => files.includes(f)) ?? own.sort().find(f => f.endsWith('.svg')),
  };
}

export function logoOf(source: string): string | null {
  const svg = source
    .replace(/<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[^\]]*\])?[^>]*>/g, '')
    .replace(/>\s+</g, '><')
    .trim();
  // A name written out wide is a smudge in a square this small; a letter says more.
  const [, width, height] = svg.match(/viewBox="\S+ \S+ (\S+) (\S+)"/) ?? [];
  return !svg || Number(width) / Number(height) > 3 ? null : svg;
}

const words = (value: unknown): string => (typeof value === 'string' ? value : '');

export function appFrom(path: string, tree: string, files: Partial<AppFiles>): CatalogApp {
  const clean = (text = '') => text.replace(/\r\n/g, '\n');
  const id = topOf(path).replace(/-timoni$/, '');
  const readme = clean(files.readme);
  const values = clean(files.values);
  const card = (yaml.load(clean(files.card)) ?? {}) as Record<string, unknown>;
  const info = section(readme, 'Application Information');
  const about = section(readme, 'Description');
  const paragraph = about.split(/\n\s*\n/).find(p => p.trim() && !/^\s*[>#|`]/.test(p)) ?? '';

  // A title left in lower case is the module's name; the app's own is in its description.
  const title = readme.match(/^# (.+)$/m)?.[1].trim() ?? id;
  const linked = paragraph.match(/^\s*\[([^\]]+)\]/)?.[1];
  const written = [linked, words(card.name)].find(n =>
    n?.toLowerCase().includes(title.toLowerCase())
  );
  const own = Array.isArray(card.categories)
    ? card.categories.filter((c): c is string => typeof c === 'string' && !!c)
    : [];

  return {
    id: id.toLowerCase(),
    path,
    tree,
    name: title === title.toLowerCase() && written ? written : title,
    description: plain(paragraph) || words(card.tagline),
    version: versionOf(info, values),
    website: firstUrl(fact(info, 'Official Website')) ?? firstUrl(paragraph),
    source: firstUrl(fact(info, 'Upstream Project')),
    categories: own.length ? own : CATEGORIES[id] ?? ['Other'],
    parts: partsOf(section(readme, 'Components')),
    needs: bullets(section(readme, 'Prerequisites')).map(line => plain(line.slice(2))),
    // Written in the settings it installs with, for anyone to read.
    knownPasswords: /\b\w*password:\s*"[^"]+"/i.test(values),
    images: imagesOf(info, values),
    logo: logoOf(clean(files.logo)),
  };
}
