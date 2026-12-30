import { describe, expect, it, vi } from 'vitest';
import {
  CatalogApp,
  installCommands,
  installedOf,
  listedApps,
  parseImage,
  SHIPPED,
} from './appCatalog';
import { Workload } from './workloads';

vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn() }));

const APPS = listedApps(SHIPPED.apps);
const find = (id: string) => APPS.find(app => app.id === id) as CatalogApp;

const running = (...images: string[]): Workload => ({
  kind: 'Deployment',
  namespace: 'web',
  name: 'site',
  labels: {},
  images,
  ownerGroups: [],
  serviceAccount: 'default',
});

describe('the shipped catalog', () => {
  it('has what the page shows for every app', () => {
    expect(APPS.length).toBeGreaterThan(80);
    expect(SHIPPED.updated).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(SHIPPED.commit).toMatch(/^[0-9a-f]{40}$/);
    for (const app of APPS) {
      expect(app.name, app.id).toBeTruthy();
      expect(app.description, app.id).toBeTruthy();
      expect(app.categories.length, app.id).toBeGreaterThan(0);
      // Used as a namespace, so it has to be allowed as one.
      expect(app.id).toMatch(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);
      expect(app.version ?? '1', app.id).toMatch(/^\d/);
    }
    expect(new Set(APPS.map(app => app.id)).size).toBe(APPS.length);
  });

  it('never lets two apps claim one image', () => {
    const images = APPS.flatMap(app => app.images);
    expect(new Set(images).size).toBe(images.length);
  });

  it('carries logos that cannot run anything', () => {
    for (const app of APPS) {
      expect(app.logo, `${app.id}: put one in scripts/logos`).toMatch(/^<svg/);
      expect(app.logo, app.id).not.toMatch(/<script/i);
    }
  });
});

describe('images', () => {
  it('are read whatever is around the name', () => {
    expect(parseImage('ghost:6')).toEqual({ repository: 'library/ghost', tag: '6' });
    expect(parseImage('docker.io/library/ghost')).toEqual({
      repository: 'library/ghost',
      tag: null,
    });
    expect(parseImage('localhost:5000/a/b:v1@sha256:00')).toEqual({
      repository: 'localhost:5000/a/b',
      tag: 'v1',
    });
  });
});

describe('what is installed', () => {
  it('is found from Docker Hub, by its short name and from a mirror', () => {
    for (const image of [
      'ghost:6.75.0',
      'docker.io/library/ghost:6.75.0',
      'harbor.corp:8443/hub/library/ghost:6.75.0',
    ]) {
      expect(installedOf(find('ghost'), [running(image)])[0]?.version, image).toBe('6.75.0');
    }
  });

  it('is found when the app is not the first container', () => {
    expect(installedOf(find('gitea'), [running('nginx:1', 'gitea/gitea:v28')])[0].version).toBe(
      '28'
    );
  });

  it('is not guessed from a database or a look-alike', () => {
    const others = [running('mysql:8.4.13'), running('postgres:18'), running('acme/my-ghost:1')];
    expect(APPS.filter(app => installedOf(app, others).length)).toEqual([]);
  });
});

describe('installing', () => {
  it('names the folder the app is really in, and a namespace of its own', () => {
    expect(installCommands(find('zammad')).map(step => step.command)).toEqual([
      'git clone --depth 1 https://github.com/evocloud-dev/evocloud-saas.git',
      'timoni -n zammad apply zammad ./evocloud-saas/zammad-timoni/zammad',
    ]);
  });
});
