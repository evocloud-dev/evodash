/**
 * What changed in evocloud-saas since the list that came with the plugin.
 *
 * Asking GitHub which commit is the latest is one small request. Only when that is
 * another than the one there already is, it asks which folders changed, and reads
 * those. All of it is read from that one commit, so a push meanwhile cannot mix
 * two versions. What was found is kept in the browser for the next time.
 *
 * GitHub answers 60 questions an hour for everybody behind one address. This asks
 * at most two, and not again within `REST`. Files do not count.
 */
import {
  AppFiles,
  appFrom,
  Catalog,
  CatalogApp,
  filesOf,
  modulesIn,
  topOf,
} from './appCatalogRead';

const API = 'https://api.github.com/repos/evocloud-dev/evocloud-saas';
const FILES = 'https://raw.githubusercontent.com/evocloud-dev/evocloud-saas';

const KEPT = 'evocloud.marketplace.list';
const REST = 10 * 60 * 1000;
/** For the first answer, which is soon there or never, and for the rest. */
const PATIENCE = { first: 10000, all: 60000 };
const AT_ONCE = 8;

/** Used as a namespace, so it has to be allowed as one. */
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

interface Kept {
  /** The commit of the list the plugin came with. After an update this starts over. */
  base: string;
  /** When GitHub was last asked. */
  asked: number;
  commit: string;
  updated: string;
  /** An app that is as it came with the plugin is only its folder. */
  apps: (CatalogApp | string)[];
}

function readKept(shipped: Catalog): { catalog: Catalog; asked: number } | null {
  try {
    const kept: Kept = JSON.parse(localStorage.getItem(KEPT) ?? 'null');
    if (kept?.base !== shipped.commit) {
      return null;
    }
    const own = new Map(shipped.apps.map(app => [app.path, app]));
    const apps = kept.apps.map(app => (typeof app === 'string' ? own.get(app)! : app));
    return {
      catalog: { commit: kept.commit, updated: kept.updated, apps },
      asked: kept.asked,
    };
  } catch {
    return null;
  }
}

function keep(shipped: Catalog, { commit, updated, apps }: Catalog, asked: number) {
  const own = new Set(shipped.apps);
  const kept: Kept = {
    base: shipped.commit,
    asked,
    commit,
    updated,
    apps: apps.map(app => (own.has(app) ? app.path : app)),
  };
  try {
    localStorage.setItem(KEPT, JSON.stringify(kept));
  } catch {
    // No room, or not allowed. It is asked again next time.
  }
}

/** The newest list there is without asking anybody. */
export const knownCatalog = (shipped: Catalog): Catalog => readKept(shipped)?.catalog ?? shipped;

async function get(url: string, signal: AbortSignal): Promise<Response> {
  const answer = await fetch(url, { signal, referrerPolicy: 'no-referrer' });
  if (!answer.ok) {
    throw new Error(`GitHub answered ${answer.status}.`);
  }
  return answer;
}

/** Runs `task` on each, a few at a time. */
async function each<T, R>(items: T[], task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const work = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await task(items[at]);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return results;
}

async function readApp(
  path: string,
  tree: string,
  commit: string,
  files: string[],
  signal: AbortSignal
): Promise<CatalogApp> {
  const texts: Partial<AppFiles> = {};
  for (const [part, file] of Object.entries(filesOf(path, files))) {
    if (file) {
      const url = `${FILES}/${commit}/${file.split('/').map(encodeURIComponent).join('/')}`;
      texts[part as keyof AppFiles] = await (await get(url, signal)).text();
    }
  }
  return appFrom(path, tree, texts);
}

async function readNew(
  known: Catalog,
  signal: AbortSignal,
  onAnswer: () => void
): Promise<Catalog> {
  const [latest] = await (await get(`${API}/commits?per_page=1`, signal)).json();
  onAnswer();
  const commit: string = latest.sha;
  if (commit === known.commit) {
    return known;
  }
  const { tree, truncated } = await (
    await get(`${API}/git/trees/${latest.commit.tree.sha}?recursive=1`, signal)
  ).json();
  // With part of the files missing, apps would seem to be gone.
  if (truncated) {
    throw new Error('GitHub did not list every file.');
  }
  const files: string[] = [];
  const folders = new Map<string, string>();
  for (const entry of tree) {
    if (entry.type === 'tree') {
      folders.set(entry.path, entry.sha);
    } else {
      files.push(entry.path);
    }
  }

  const before = new Map(known.apps.map(app => [app.path, app]));
  const found = await each(modulesIn(files), async path => {
    const old = before.get(path);
    const now = folders.get(topOf(path))!;
    if (old?.tree === now) {
      return old;
    }
    const app = await readApp(path, now, commit, files, signal).catch(err => {
      // One that is written wrong stays as it was. Anything else is not about this app.
      if (err?.name === 'YAMLException') {
        return old ?? null;
      }
      throw err;
    });
    if (!app || !NAME.test(app.id)) {
      return null;
    }
    // One without a logo of its own keeps the one that came with the plugin.
    return app.logo || !old?.logo ? app : { ...app, logo: old.logo };
  });
  const ids = new Set<string>();
  const apps = found.filter(
    (app): app is CatalogApp => !!app && !ids.has(app.id) && !!ids.add(app.id)
  );
  if (!apps.length) {
    throw new Error('There were no apps in it.');
  }
  return { commit, updated: String(latest.commit.committer.date).slice(0, 10), apps };
}

let asking: Promise<Catalog> | null = null;

/** The list as it is on GitHub now. Fails where GitHub cannot be reached. */
export function latestCatalog(shipped: Catalog): Promise<Catalog> {
  const kept = readKept(shipped);
  const age = kept ? Date.now() - kept.asked : Infinity;
  if (kept && age >= 0 && age < REST) {
    return Promise.resolve(kept.catalog);
  }
  asking ??= (async () => {
    const stop = new AbortController();
    const first = setTimeout(() => stop.abort(), PATIENCE.first);
    const all = setTimeout(() => stop.abort(), PATIENCE.all);
    try {
      const catalog = await readNew(kept?.catalog ?? shipped, stop.signal, () =>
        clearTimeout(first)
      );
      keep(shipped, catalog, Date.now());
      return catalog;
    } finally {
      clearTimeout(first);
      clearTimeout(all);
      asking = null;
    }
  })();
  return asking;
}
