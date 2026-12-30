/**
 * Writes the list that comes with the SaaS Marketplace, src/data/evocloudApps.json,
 * from a checkout of https://github.com/evocloud-dev/evocloud-saas:
 *
 *   git clone --depth 1 https://github.com/evocloud-dev/evocloud-saas.git ../evocloud-saas
 *   node scripts/app-catalog.mjs ../evocloud-saas
 *
 * The page shows this list at once and then asks GitHub what changed since; see
 * src/k8s/liveCatalog.ts. It is all there is where there is no internet, and the
 * newer it is, the less there is to ask for. So run this before a release.
 *
 * An app whose folder has no logo gets the one in scripts/logos, if there is one
 * with its id. Those are the projects' own, most by way of dashboardicons.com. One
 * can go once the folder has a logo.svg.
 *
 * Needs Node 22.18 or later, which can run the TypeScript this shares with the page.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appFrom, filesOf, logoOf, modulesIn, topOf } from '../src/k8s/appCatalogRead.ts';

const repo = process.argv[2];
if (!repo || !existsSync(join(repo, 'categories.yaml'))) {
  console.error('Usage: node scripts/app-catalog.mjs <checkout of evocloud-saas>');
  process.exit(1);
}

const git = (...args) =>
  execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim();

const files = git('ls-tree', '-r', '--name-only', '-z', 'HEAD').split('\0');
const apps = modulesIn(files).map(path => {
  const texts = Object.entries(filesOf(path, files))
    .filter(([, file]) => file)
    .map(([part, file]) => [part, readFileSync(join(repo, file), 'utf8')]);
  const app = appFrom(path, git('rev-parse', `HEAD:${topOf(path)}`), Object.fromEntries(texts));
  const ours = new URL(`./logos/${app.id}.svg`, import.meta.url);
  if (!app.logo && existsSync(ours)) app.logo = logoOf(readFileSync(ours, 'utf8'));
  if (!app.logo) console.warn(`${app.id}: no logo, shown as a letter`);
  if (app.categories[0] === 'Other') console.warn(`${app.id}: no category, filed under Other`);
  return app;
});
apps.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

const [commit, day] = git('log', '-1', '--format=%H %cI').split(' ');
writeFileSync(
  new URL('../src/data/evocloudApps.json', import.meta.url),
  JSON.stringify({ commit, updated: day.slice(0, 10), apps }, null, 1) + '\n'
);
console.log(`${apps.length} apps written to src/data/evocloudApps.json`);
