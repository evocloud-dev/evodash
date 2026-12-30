import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listedApps } from './appCatalog';
import { appFrom, Catalog, filesOf, modulesIn } from './appCatalogRead';
import { knownCatalog, latestCatalog } from './liveCatalog';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn() }));

const readme = (name: string, version: string) =>
  `# ${name}\n\n## Description\n\n${name} does things.\n\n## Application Information\n\n- **Version:** ${version}\n- **Official Website:** https://${name.toLowerCase()}.org\n`;

/** evocloud-saas at some commit: each folder with what git calls it, and its files. */
type Repo = Record<string, { tree: string; files: Record<string, string> }>;
const app = (name: string, version: string, more: Record<string, string> = {}) => ({
  tree: `${name}-${version}`,
  files: { 'timoni.cue': '', 'README.md': readme(name, version), 'values.cue': '', ...more },
});
const OLD: Repo = { ghost: app('Ghost', '6.0.0'), grav: app('Grav', '2.0.0') };
const NEW: Repo = {
  ghost: app('Ghost', '6.1.0'),
  grav: OLD.grav,
  sea: app('Seafile', '14.0.0', { 'logo.svg': '<?xml version="1.0"?>\n<svg></svg>' }),
};

const pathsOf = (repo: Repo) =>
  Object.entries(repo).flatMap(([dir, { files }]) => Object.keys(files).map(f => `${dir}/${f}`));
const catalogOf = (commit: string, repo: Repo): Catalog => ({
  commit,
  updated: '2026-12-01',
  apps: Object.entries(repo).map(([path, { tree, files }]) =>
    appFrom(path, tree, { readme: files['README.md'], values: files['values.cue'] })
  ),
});

const get = vi.fn();
/** GitHub with this on it. `answers` go before what it would say. */
function github(commit: string, repo: Repo, answers: Record<string, () => unknown> = {}) {
  get.mockImplementation(async (url: string) => {
    const own = Object.keys(answers).find(part => url.includes(part));
    if (own) {
      return answers[own]();
    }
    const json = (value: unknown) => ({ ok: true, json: async () => value });
    if (url.includes('/commits?')) {
      const tree = { sha: 'root' };
      return json([{ sha: commit, commit: { tree, committer: { date: '2026-12-30T10:00:00Z' } } }]);
    }
    if (url.includes('/git/trees/')) {
      return json({
        truncated: false,
        tree: [
          ...Object.entries(repo).map(([path, { tree }]) => ({ path, type: 'tree', sha: tree })),
          ...pathsOf(repo).map(path => ({ path, type: 'blob', sha: 'x' })),
        ],
      });
    }
    const [dir, file] = url.split(`/${commit}/`)[1].split('/');
    return { ok: true, text: async () => repo[dir].files[file] };
  });
}
const asked = () => get.mock.calls.map(([url]) => String(url));
const versions = ({ apps }: Catalog) =>
  Object.fromEntries(apps.map(({ name, version }) => [name, version]));

let shipped: Catalog;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
  localStorage.clear();
  get.mockReset();
  vi.stubGlobal('fetch', get);
  shipped = catalogOf('one', OLD);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const later = () => vi.setSystemTime(Date.now() + 11 * 60 * 1000);

describe('looking for newer apps', () => {
  it('asks one thing when nothing changed', async () => {
    github('one', OLD);
    expect(await latestCatalog(shipped)).toEqual(shipped);
    expect(asked()).toHaveLength(1);
  });

  it('reads only what changed, all from the same commit', async () => {
    github('two', NEW);
    const found = await latestCatalog(shipped);
    expect(versions(found)).toEqual({ Ghost: '6.1.0', Grav: '2.0.0', Seafile: '14.0.0' });
    expect(found).toMatchObject({ commit: 'two', updated: '2026-12-30' });
    expect(found.apps.find(a => a.name === 'Seafile')!.logo).toBe('<svg></svg>');
    const files = asked().filter(url => url.includes('raw.'));
    expect(files).toHaveLength(5);
    expect(files.every(url => url.includes('/two/') && !url.includes('/grav/'))).toBe(true);
  });

  it('keeps the logo that came with the plugin until the app has its own', async () => {
    shipped.apps[0].logo = '<svg id="ours"></svg>';
    const logo = async (repo: Repo) => {
      localStorage.clear();
      github('two', repo);
      return (await latestCatalog(shipped)).apps.find(a => a.name === 'Ghost')!.logo;
    };
    expect(await logo(NEW)).toBe('<svg id="ours"></svg>');
    const own = app('Ghost', '6.1.0', { 'logo.svg': '<svg id="own"></svg>' });
    expect(await logo({ ...NEW, ghost: own })).toBe('<svg id="own"></svg>');
  });

  it('drops an app that is gone', async () => {
    github('two', { grav: OLD.grav });
    expect(versions(await latestCatalog(shipped))).toEqual({ Grav: '2.0.0' });
  });

  it('keeps what it found, and rests before asking again', async () => {
    github('two', NEW);
    const found = await latestCatalog(shipped);
    expect(knownCatalog(shipped)).toEqual(found);
    get.mockClear();
    expect(await latestCatalog(shipped)).toEqual(found);
    expect(asked()).toHaveLength(0);
    later();
    expect(await latestCatalog(shipped)).toEqual(found);
    expect(asked()).toHaveLength(1);
  });

  it('starts over when the plugin came with another list', async () => {
    github('two', NEW);
    await latestCatalog(shipped);
    const next = catalogOf('three', { grav: OLD.grav });
    expect(knownCatalog(next)).toBe(next);
  });

  it.each([
    ['there is no internet', '/commits?', () => Promise.reject(new TypeError('no'))],
    ['it was asked too often', '/git/trees/', () => ({ ok: false, status: 403 })],
    ['a file cannot be read', 'sea/README.md', () => ({ ok: false, status: 500 })],
    [
      'files are left out',
      '/git/trees/',
      () => ({ ok: true, json: async () => ({ tree: [], truncated: true }) }),
    ],
  ])('fails and changes nothing when %s', async (_why, part, answer) => {
    github('two', NEW, { [part]: answer });
    await expect(latestCatalog(shipped)).rejects.toThrow();
    expect(knownCatalog(shipped)).toBe(shipped);
    github('two', NEW);
    expect((await latestCatalog(shipped)).apps).toHaveLength(3);
  });

  it('gives up soon when nobody answers', async () => {
    get.mockImplementation(
      (_url, { signal }) =>
        new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped'))))
    );
    const answer = expect(latestCatalog(shipped)).rejects.toThrow('stopped');
    await vi.advanceTimersByTimeAsync(10000);
    await answer;
  });

  it('leaves an app as it was when its card is written wrong', async () => {
    const wrong = { ...NEW, ghost: app('Ghost', '6.1.0', { 'catalog.yaml': 'name: [' }) };
    github('two', wrong);
    expect(versions(await latestCatalog(shipped))).toMatchObject({
      Ghost: '6.0.0',
      Seafile: '14.0.0',
    });
  });

  it('does not mind a browser that keeps nothing', async () => {
    github('two', NEW);
    localStorage.setItem('evocloud.marketplace.list', '{broken');
    expect((await latestCatalog(shipped)).apps).toHaveLength(3);
  });
});

describe('reading the repository', () => {
  it('finds modules at the top or one down, with names safe to put in a command', () => {
    const files = ['a/timoni.cue', 'b-timoni/b/timoni.cue', 'c/x/y/timoni.cue', 'a/sub/timoni.cue'];
    expect(modulesIn([...files, 'd; rm/timoni.cue', '../e/timoni.cue', 'README.md'])).toEqual([
      'a',
      'b-timoni/b',
    ]);
  });

  it('takes a folder’s own files only', () => {
    const files = ['a/README.md', 'a/docs/values.cue', 'ab/catalog.yaml', 'a/z.svg', 'a/b.svg'];
    expect(filesOf('a', files)).toEqual({ readme: 'a/README.md', logo: 'a/b.svg' });
    const logos = ['a/a.svg', 'a/icon.svg', 'a/logo.svg'];
    expect(filesOf('a', logos).logo).toBe('a/logo.svg');
    expect(filesOf('a-timoni/a', ['a-timoni/logo.svg', 'a-timoni/a/x.svg']).logo).toBe(
      'a-timoni/logo.svg'
    );
  });

  it('ignores categories that are not words', () => {
    expect(appFrom('x', 't', { card: 'categories: [1, {a: b}]' }).categories).toEqual(['Other']);
    expect(appFrom('x', 't', { card: 'categories: [CMS/DXP]' }).categories).toEqual(['CMS/DXP']);
  });

  it('tells apps apart by images no other one runs', () => {
    const [one] = shipped.apps;
    const apps = [
      { ...one, name: 'B', images: ['x/shared', 'x/b'] },
      { ...one, name: 'a', images: ['x/shared'] },
    ];
    expect(listedApps(apps).map(a => [a.name, a.images])).toEqual([
      ['a', []],
      ['B', ['x/b']],
    ]);
  });
});
