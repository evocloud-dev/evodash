/**
 * Writes the SaaS Marketplace's catalog, src/data/evocloudApps.json, from a
 * checkout of https://github.com/evocloud-dev/evocloud-saas:
 *
 *   git clone --depth 1 https://github.com/evocloud-dev/evocloud-saas.git ../evocloud-saas
 *   node scripts/app-catalog.mjs ../evocloud-saas
 *
 * The catalog is shipped in the plugin, logos and all, instead of being read
 * from GitHub when the page opens: EvoCloud is also run where there is no
 * internet. The price is that it is as old as the last run, so the page says
 * which day it is from. Run this again when apps are added or updated.
 */
import yaml from 'js-yaml';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const repo = process.argv[2];
if (!repo || !existsSync(join(repo, 'categories.yaml'))) {
  console.error('Usage: node scripts/app-catalog.mjs <checkout of evocloud-saas>');
  process.exit(1);
}

/**
 * Categories for apps whose folder has no catalog.yaml to say so. The names are
 * those of evocloud-saas/categories.yaml, plus "Media" and "IT Operations" for
 * the apps none of those fit. A catalog.yaml wins over this list, so an entry
 * here can go once its app has one.
 */
const CATEGORIES = {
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
      'postgres\\w*|postgis|pgvector|spilo\\S*|mysql\\S*|mariadb\\S*|percona\\S*|mongo\\w*|clickhouse\\S*',
      'redis\\S*|valkey\\S*|dragonfly|memcached|rabbitmq|nats|socketcluster|mercure|soketi',
      'elasticsearch|opensearch|solr|meilisearch|typesense',
      'minio\\S*|mc|keycloak|oauth2-proxy|coturn|haproxy|nginx\\S*|httpd|caddy|traefik|envoy',
      'busybox|debian|ubuntu|alpine|curl\\S*|kubectl|openssl|k8s|os-shell|git|node|python|php',
      'chrome\\S*|chromium|browserless|gotenberg|tika\\S*|livekit\\S*|temporal\\S*|geoipupdate',
      'mailpit|mailhog|inbucket|base-notebook|simple-file-upload|kokoro\\S*|docspecio/api|\\S*exporter',
    ].join('|') +
    ')$'
);

const text = path => (existsSync(path) ? readFileSync(path, 'utf8').replace(/\r\n/g, '\n') : '');

const plain = markdown =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** What is under a `## Heading`, up to the next one. */
function section(readme, heading) {
  const from = readme.search(new RegExp(`^## ${heading}\\s*$`, 'm'));
  if (from < 0) return '';
  const rest = readme.slice(readme.indexOf('\n', from) + 1);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

const bullets = block => block.split('\n').filter(line => /^[-*] /.test(line));

/** `- **Version:** 1.2` and `- **Version**: 1.2` alike. */
function fact(info, label) {
  const line = bullets(info).find(l => l.toLowerCase().includes(`**${label.toLowerCase()}`));
  return line?.replace(/^[-*]\s+\*\*[^*]+\*\*:?\s*/, '').trim() ?? '';
}

const firstUrl = value => value.match(/https?:\/\/[^\s)\]]+/)?.[0] ?? null;

/** `docker.io/ghost:6@sha256:…` as `library/ghost`: no registry, tag or digest. */
function imageRepository(image) {
  const parts = image
    .replace(/@.*$/, '')
    .replace(/:[^/:]*$/, '')
    .split('/');
  if (parts.length > 1 && /[.:]|^localhost$/.test(parts[0])) parts.shift();
  return parts.length === 1 ? `library/${parts[0]}` : parts.join('/');
}

function imagesOf(info, values) {
  const found = [];
  const looksLikeOne = s => /^[a-z0-9][\w.:/@-]*$/.test(s) && /[/:]/.test(s);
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
function versionOf(info, values) {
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
function partsOf(components) {
  const parts = [];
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

/** The folders with a module in them, at the top or one down. */
function modules() {
  const folders = dir =>
    readdirSync(join(repo, dir), { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .map(e => (dir ? `${dir}/${e.name}` : e.name));
  return folders('').flatMap(top =>
    existsSync(join(repo, top, 'timoni.cue'))
      ? [top]
      : folders(top).filter(sub => existsSync(join(repo, sub, 'timoni.cue')))
  );
}

function logoOf(dir) {
  const file = readdirSync(join(repo, dir)).find(f => f.endsWith('.svg'));
  if (!file) return null;
  const svg = text(join(repo, dir, file))
    .replace(/<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[^\]]*\])?[^>]*>/g, '')
    .replace(/>\s+</g, '><')
    .trim();
  // A name written out wide is a smudge in a square this small; a letter says more.
  const [, width, height] = svg.match(/viewBox="\S+ \S+ (\S+) (\S+)"/) ?? [];
  return width / height > 3 ? null : svg;
}

const apps = modules().map(path => {
  const dir = join(repo, path);
  const id = path.split('/')[0].replace(/-timoni$/, '');
  const readme = text(join(dir, 'README.md'));
  const values = text(join(dir, 'values.cue'));
  const card = yaml.load(text(join(dir, 'catalog.yaml'))) ?? {};
  const info = section(readme, 'Application Information');
  const about = section(readme, 'Description');
  const paragraph = about.split(/\n\s*\n/).find(p => p.trim() && !/^\s*[>#|`]/.test(p)) ?? '';

  // A title left in lower case is the module's name; the app's own is in its description.
  const title = readme.match(/^# (.+)$/m)?.[1].trim() ?? id;
  const linked = paragraph.match(/^\s*\[([^\]]+)\]/)?.[1];
  const written = [linked, card.name].find(n => n?.toLowerCase().includes(title.toLowerCase()));
  const name = title === title.toLowerCase() && written ? written : title;

  const categories = card.categories ?? CATEGORIES[id];
  if (!categories) console.warn(`${id}: no category, filed under Other`);

  return {
    id: id.toLowerCase(),
    path,
    name,
    description: plain(paragraph) || card.tagline || '',
    version: versionOf(info, values),
    website: firstUrl(fact(info, 'Official Website')) ?? firstUrl(paragraph),
    source: firstUrl(fact(info, 'Upstream Project')),
    categories: categories ?? ['Other'],
    parts: partsOf(section(readme, 'Components')),
    needs: bullets(section(readme, 'Prerequisites')).map(line => plain(line.slice(2))),
    // Written in the settings it installs with, for anyone to read.
    knownPasswords: /\b\w*password:\s*"[^"]+"/i.test(values),
    images: imagesOf(info, values),
    logo: logoOf(path),
  };
});

// An image two apps run cannot say which of them is there.
const uses = new Map();
for (const app of apps) {
  for (const image of app.images) uses.set(image, (uses.get(image) ?? 0) + 1);
}
for (const app of apps) {
  app.images = app.images.filter(image => uses.get(image) === 1);
}

apps.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
const updated = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%cI'], {
  encoding: 'utf8',
});
const out = new URL('../src/data/evocloudApps.json', import.meta.url);
writeFileSync(out, JSON.stringify({ updated: updated.trim().slice(0, 10), apps }, null, 1) + '\n');
console.log(`${apps.length} apps written to src/data/${basename(out.pathname)}`);
