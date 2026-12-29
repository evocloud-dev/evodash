/**
 * The apps EvoCloud packages, and which of them this cluster already runs.
 *
 * The list is evocloud-saas, written into the plugin by scripts/app-catalog.mjs.
 * That file says why it is shipped rather than fetched.
 *
 * What is running is recognised by image, not by how it was installed: the page
 * is there to answer "do we have this already?", and an app put there with Helm
 * or by hand is as much there as one from the catalog.
 */
import catalog from '../data/evocloudApps.json';
import { Workload } from './workloads';

export interface CatalogApp {
  id: string;
  /** Its folder in evocloud-saas. */
  path: string;
  name: string;
  description: string;
  version: string | null;
  website: string | null;
  source: string | null;
  categories: string[];
  /** What gets installed: the app, its database, its storage. */
  parts: { name: string; what: string }[];
  needs: string[];
  /** Its default settings carry passwords anyone can read. */
  knownPasswords: boolean;
  /** Images only this app runs, without registry or tag: `library/ghost`. */
  images: string[];
  /** SVG source. */
  logo: string | null;
}

/** Somewhere an app was found running. */
export interface Installed {
  workload: Workload;
  /** The tag it runs, without a leading `v`; null when the image has none. */
  version: string | null;
}

export const APPS: CatalogApp[] = catalog.apps;

/** The day evocloud-saas was last changed when the list was made. */
export const CATALOG_DATE: string = catalog.updated;

const REPO = 'https://github.com/evocloud-dev/evocloud-saas';

export const appPage = (app: CatalogApp) => `${REPO}/tree/main/${app.path}#readme`;

/**
 * An image's name and tag, with Docker Hub's official images written out as
 * `library/…`, which is what `ghost:6` is short for.
 */
export function parseImage(image: string): { repository: string; tag: string | null } {
  const [named] = image.split('@');
  // A colon before the last slash is a registry's port, not a tag.
  const colon = named.indexOf(':', named.lastIndexOf('/') + 1);
  const repository = (colon < 0 ? named : named.slice(0, colon)).replace(
    /^(index\.)?docker\.io\//,
    ''
  );
  return {
    repository: repository.includes('/') ? repository : `library/${repository}`,
    tag: colon < 0 ? null : named.slice(colon + 1),
  };
}

/**
 * Where an app runs.
 *
 * Matched on the end of the image's name, so a copy in the company's own
 * registry counts: `harbor.corp/hub/library/ghost` is still Ghost.
 */
export function installedOf(app: CatalogApp, workloads: Workload[]): Installed[] {
  return workloads.flatMap(workload => {
    for (const image of workload.images) {
      const { repository, tag } = parseImage(image);
      if (app.images.some(own => repository === own || repository.endsWith(`/${own}`))) {
        return [{ workload, version: tag?.replace(/^v(?=\d)/, '') ?? null }];
      }
    }
    return [];
  });
}

export interface InstallCommand {
  label: string;
  command: string;
}

/**
 * How to install an app by hand.
 *
 * Not taken from its README: several of those name a folder that is not there.
 * It gets a namespace of its own, since the READMEs' `default` would mix every
 * app's database and storage together.
 */
export function installCommands(app: CatalogApp): InstallCommand[] {
  return [
    { label: 'Get the EvoCloud apps', command: `git clone --depth 1 ${REPO}.git` },
    {
      label: `Install ${app.name}`,
      command: `timoni -n ${app.id} apply ${app.id} ./evocloud-saas/${app.path}`,
    },
  ];
}
