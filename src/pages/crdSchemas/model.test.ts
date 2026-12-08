import { describe, expect, it, vi } from 'vitest';
import { sortRows } from '../../ui/listModel';
import {
  apiVersionOf,
  buildBuiltinViews,
  buildKindViews,
  buildSchemaViews,
  compareVersions,
  groupLabel,
  KindView,
  orderSchemas,
  projectsOf,
  SORT_FIELDS,
  versionRank,
} from './model';

// ui/chrome pulls in Headlamp, which does not load outside the app; the model
// only needs its text matching, which none of these tests use.
vi.mock('../../ui/chrome', () => ({ fuzzyMatch: () => true, fuzzyMatchAny: () => true }));

const view = (kind: string, version: string): KindView =>
  ({ key: `${kind}/${version}`, kind, version } as KindView);

/** A CRD as Headlamp hands it over, with just what the model reads. */
const crd = (
  name: string,
  group: string,
  kind: string,
  versions: { name: string; served?: boolean; storage?: boolean }[],
  labels: Record<string, string> = {},
  annotations: Record<string, string> = {}
) => ({
  metadata: { name, uid: name, labels, annotations },
  jsonData: {
    spec: {
      group,
      scope: 'Namespaced',
      names: { kind, plural: name.split('.')[0] },
      versions: versions.map(v => ({ served: true, storage: false, ...v })),
    },
  },
});

describe('buildKindViews', () => {
  it('folds every version of a CRD into one entry that opens on the newest served one', () => {
    const kinds = buildKindViews(
      buildSchemaViews([
        crd('policies.policies.kyverno.io', 'policies.kyverno.io', 'Policy', [
          { name: 'v1alpha1' },
          { name: 'v1beta1', storage: true },
          { name: 'v1' },
        ]),
        crd('updaterequests.kyverno.io', 'kyverno.io', 'UpdateRequest', [
          { name: 'v1beta1', served: false },
          { name: 'v2', storage: true },
        ]),
      ])
    );
    expect(kinds).toHaveLength(2);
    const policy = kinds.find(k => k.kind === 'Policy');
    expect(policy?.version).toBe('v1');
    expect(policy?.versions.map(v => v.version)).toEqual(['v1', 'v1beta1', 'v1alpha1']);
    expect(policy?.key).toBe('policies.policies.kyverno.io');
    expect(kinds.find(k => k.kind === 'UpdateRequest')?.version).toBe('v2');
  });

  it('opens on the newest version when none is served', () => {
    const [kind] = buildKindViews(
      buildSchemaViews([
        crd('olds.example.com', 'example.com', 'Old', [
          { name: 'v1alpha1', served: false },
          { name: 'v1beta1', served: false },
        ]),
      ])
    );
    expect(kind.version).toBe('v1beta1');
  });
});

describe('projectsOf', () => {
  it('names each project once, with the version most of its CRDs report', () => {
    const helm = { 'meta.helm.sh/release-name': 'kyverno-operator' };
    const kinds = buildKindViews(
      buildSchemaViews([
        crd(
          'policies.kyverno.io',
          'kyverno.io',
          'Policy',
          [{ name: 'v1' }],
          { 'app.kubernetes.io/part-of': 'kyverno-operator-crds', 'helm.sh/chart': 'crds-3.8.2' },
          helm
        ),
        crd(
          'policyreports.wgpolicyk8s.io',
          'wgpolicyk8s.io',
          'PolicyReport',
          [{ name: 'v1alpha2' }],
          { 'helm.sh/chart': 'crds-3.8.2' },
          helm
        ),
        crd('mutatingpolicies.policies.kyverno.io', 'policies.kyverno.io', 'MutatingPolicy', [
          { name: 'v1' },
        ]),
        crd('applications.core.oam.dev', 'core.oam.dev', 'Application', [{ name: 'v1beta1' }]),
      ])
    );
    const projects = projectsOf(kinds);
    expect(Array.from(projects.keys())).toEqual(['KubeVela', 'Kyverno']);
    expect(projects.get('Kyverno')).toMatchObject({
      name: 'Kyverno',
      version: '3.8.2',
      apiVersion: 'v1',
      kinds: 3,
      groups: ['kyverno.io', 'wgpolicyk8s.io', 'policies.kyverno.io'],
    });
    expect(projects.get('KubeVela')?.version).toBeNull();
  });
});

describe('versionRank', () => {
  it('ranks GA above beta above alpha, and by number within each', () => {
    const versions = ['v1alpha1', 'v1beta1', 'v1', 'v2', 'v10', 'v1beta2', 'v2alpha1'];
    const ranked = [...versions].sort((a, b) => versionRank(b) - versionRank(a));
    expect(ranked).toEqual(['v10', 'v2', 'v1', 'v1beta2', 'v1beta1', 'v2alpha1', 'v1alpha1']);
  });

  it('agrees with compareVersions', () => {
    const versions = ['v1alpha1', 'v1beta1', 'v1', 'v2', 'v10', 'v1beta2', 'v2alpha1', 'latest'];
    const byRank = [...versions].sort((a, b) => versionRank(b) - versionRank(a));
    const byCompare = [...versions].sort((a, b) => compareVersions({ version: a }, { version: b }));
    expect(byRank).toEqual(byCompare);
  });

  it('puts a name that is not a Kubernetes version below every real one', () => {
    expect(versionRank('latest')).toBeLessThan(versionRank('v1alpha1'));
  });
});

describe('schema sort', () => {
  it('keeps a kind’s versions newest first when sorted by kind', () => {
    const ordered = orderSchemas([
      view('Gateway', 'v1beta1'),
      view('App', 'v1'),
      view('Gateway', 'v1'),
    ]);
    const byKind = SORT_FIELDS.find(f => f.key === 'kind');
    expect(sortRows(ordered, byKind, 'asc').map(s => s.key)).toEqual([
      'App/v1',
      'Gateway/v1',
      'Gateway/v1beta1',
    ]);
  });

  it('sorts by version precedence, not by the string', () => {
    const byVersion = SORT_FIELDS.find(f => f.key === 'version');
    const rows = [view('A', 'v1beta1'), view('B', 'v10'), view('C', 'v2')];
    expect(sortRows(rows, byVersion, 'desc').map(s => s.version)).toEqual(['v10', 'v2', 'v1beta1']);
  });
});

describe('buildBuiltinViews', () => {
  const resource = (group: string, version: string, kind: string, plural: string) => ({
    group,
    version,
    kind,
    plural,
    namespaced: true,
    shortNames: [],
    categories: [],
    preferred: version === 'v2' || version === 'v1',
  });

  it('turns discovery into kinds, leaving out the groups CRDs already cover', () => {
    const views = buildBuiltinViews(
      [
        resource('', 'v1', 'Pod', 'pods'),
        resource('autoscaling', 'v1', 'HorizontalPodAutoscaler', 'horizontalpodautoscalers'),
        resource('autoscaling', 'v2', 'HorizontalPodAutoscaler', 'horizontalpodautoscalers'),
        resource('kyverno.io', 'v1', 'Policy', 'policies'),
      ],
      'v1.37.0',
      new Set(['kyverno.io'])
    );
    expect(views.map(v => v.crdName)).toEqual([
      'pods',
      'horizontalpodautoscalers.autoscaling',
      'horizontalpodautoscalers.autoscaling',
    ]);
    expect(views[0]).toMatchObject({
      builtin: true,
      project: 'Kubernetes',
      projectVersion: 'v1.37.0',
      source: 'Built into Kubernetes v1.37.0',
    });

    const kinds = buildKindViews(views);
    const hpa = kinds.find(k => k.kind === 'HorizontalPodAutoscaler');
    expect(hpa?.version).toBe('v2');
    expect(hpa?.versions.map(v => v.version)).toEqual(['v2', 'v1']);
  });

  it('writes the core group as core and its apiVersion without a slash', () => {
    expect(groupLabel('')).toBe('core');
    expect(apiVersionOf({ group: '', version: 'v1' })).toBe('v1');
    expect(apiVersionOf({ group: 'apps', version: 'v1' })).toBe('apps/v1');
  });
});

describe('kind type', () => {
  it('tells CRDs, Kubernetes built-ins and add-on APIs apart', () => {
    const builtins = buildBuiltinViews(
      [
        { group: 'apps', version: 'v1', kind: 'Deployment', plural: 'deployments' },
        {
          group: 'spdx.softwarecomposition.kubescape.io',
          version: 'v1beta1',
          kind: 'SBOMSyft',
          plural: 'sbomsyfts',
        },
      ].map(r => ({ ...r, namespaced: true, shortNames: [], categories: [], preferred: true })),
      null,
      new Set()
    );
    const crds = buildSchemaViews([
      crd('applications.core.oam.dev', 'core.oam.dev', 'Application', [{ name: 'v1beta1' }]),
    ]);
    expect([...crds, ...builtins].map(v => [v.kind, v.type])).toEqual([
      ['Application', 'crd'],
      ['Deployment', 'builtin'],
      ['SBOMSyft', 'addon'],
    ]);
  });
});
