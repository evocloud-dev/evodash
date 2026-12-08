import { describe, expect, it, vi } from 'vitest';
import { version as pluginVersion } from '../../../package.json';
import { Controller, controllersOf } from '../../k8s/controllers';
import { HelmReleaseInfo, helmReleasesOf } from '../../k8s/helmReleases';
import { Workload, workloadsOf } from '../../k8s/workloads';
import {
  imagePath,
  imageVersion,
  projectBadge,
  ProjectRef,
  runningVersionOf as versionOf,
  runningVersions,
} from './runningVersions';

// These modules fetch through Headlamp, which does not load outside the app.
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn() }));

const w = (
  kind: Workload['kind'],
  id: string,
  images: string[],
  labels: Record<string, string> = {},
  ownerGroups: string[] = [],
  serviceAccount = 'default'
): Workload => {
  const [namespace, name] = id.split('/');
  return { kind, namespace, name, images, labels, ownerGroups, serviceAccount };
};

const project = (name: string, groups: string[] = [], tags: ProjectRef['tags'] = []) => ({
  name,
  groups,
  tags,
});

/** A known project, by its running programs alone. */
const runningVersionOf = (name: string, workloads: Workload[]) =>
  versionOf(project(name), { workloads, releases: [], controllers: [] });

describe('imagePath and imageVersion', () => {
  it('drops the registry, tag and digest from the path', () => {
    expect(imagePath('quay.io/cilium/operator-generic:v1.18.2@sha256:abc')).toBe(
      'cilium/operator-generic'
    );
    expect(imagePath('oamdev/vela-core:v1.11.0')).toBe('oamdev/vela-core');
    expect(imagePath('localhost:5000/team/app:1.0.0')).toBe('team/app');
    expect(imagePath('nginx')).toBe('nginx');
  });

  it('takes only release numbers as versions', () => {
    expect(imageVersion('quay.io/cilium/cilium:v1.18.2@sha256:abc')).toBe('v1.18.2');
    expect(imageVersion('oamdev/velaux:v1.8.0-rc.3')).toBe('v1.8.0-rc.3');
    // Another build of a release is still that release; a pre-release is not.
    expect(imageVersion('cilium/cilium:v1.18.2-fips')).toBe('v1.18.2');
    expect(imageVersion('acme/app:1.27-distroless-debug')).toBe('1.27');
    expect(imageVersion('acme/app:1.0.0-rc')).toBe('1.0.0-rc');
    expect(imageVersion('nginx:latest')).toBeNull();
    expect(imageVersion('nginx')).toBeNull();
    expect(imageVersion('kindest/kindnetd:v20260820-69b56db7')).toBeNull();
  });
});

describe('runningVersionOf', () => {
  it('reads Cilium from its agent and operator, ignoring its other images', () => {
    const workloads = [
      w('DaemonSet', 'kube-system/cilium', ['quay.io/cilium/cilium:v1.18.2@sha256:abc']),
      w('DaemonSet', 'kube-system/cilium-envoy', ['quay.io/cilium/cilium-envoy:v1.34.4']),
      w('Deployment', 'kube-system/cilium-operator', ['quay.io/cilium/operator-generic:v1.18.2']),
      w('Deployment', 'kube-system/hubble-relay', ['quay.io/cilium/hubble-relay:v1.18.2']),
    ];
    expect(runningVersionOf('Cilium', workloads)).toEqual({
      version: 'v1.18.2',
      from: 'the image of DaemonSet kube-system/cilium (quay.io/cilium/cilium:v1.18.2@sha256:abc)',
    });
  });

  it('reads KubeVela from vela-core, not its other programs', () => {
    const workloads = [
      w('Deployment', 'vela-system/vela-workflow', ['oamdev/vela-workflow:v0.7.2']),
      w('Deployment', 'vela-system/velaux-server', ['oamdev/velaux:v1.8.0-rc.3']),
      w('Deployment', 'vela-system/vela-core', ['oamdev/vela-core:v1.11.0']),
    ];
    expect(runningVersionOf('KubeVela', workloads)?.version).toBe('v1.11.0');
  });

  it('falls back to the version label on the project’s own workloads', () => {
    const workloads = [
      w('Deployment', 'tools/widget', ['example/widget:abc123'], {
        'app.kubernetes.io/part-of': 'velero',
        'app.kubernetes.io/version': '1.16.0',
      }),
    ];
    expect(runningVersionOf('Velero', workloads)).toEqual({
      version: '1.16.0',
      from: 'the version label on Deployment tools/widget',
    });
  });

  it('reads the images naming the project', () => {
    const agree = [
      w('Deployment', 'lh/a', ['longhornio/longhorn-ui:v1.9.0']),
      w('DaemonSet', 'lh/b', ['longhornio/longhorn-engine:v1.9.0']),
    ];
    expect(runningVersionOf('Longhorn', agree)?.version).toBe('v1.9.0');

    const kubescape = [
      w('Deployment', 'kubescape/kubescape', ['quay.io/kubescape/kubescape:v4.0.14']),
      w('Deployment', 'kubescape/operator', ['quay.io/kubescape/operator:v0.2.172']),
    ];
    // Its own image over its helpers, which are versioned apart.
    expect(runningVersionOf('Kubescape', kubescape)?.version).toBe('v4.0.14');
  });

  it('answers nothing for a project with no program on the cluster', () => {
    expect(
      runningVersionOf('EvoCloud', [w('Deployment', 'shop/web', ['nginx:1.27-alpine'])])
    ).toBeNull();
  });
});

describe('runningVersions', () => {
  it('leaves out the projects it cannot answer for', () => {
    const map = runningVersions([project('KubeVela'), project('EvoCloud')], {
      workloads: [w('Deployment', 'vela-system/vela-core', ['oamdev/vela-core:v1.11.0'])],
      releases: [],
      controllers: [],
    });
    expect(Array.from(map.keys())).toEqual(['KubeVela']);
  });
});

describe('workloadsOf', () => {
  it('keeps name, labels and container images', () => {
    expect(
      workloadsOf('DaemonSet', {
        items: [
          {
            metadata: {
              name: 'cilium',
              namespace: 'kube-system',
              labels: { a: 'b' },
              ownerReferences: [{ apiVersion: 'example.com/v1' }],
            },
            spec: {
              template: { spec: { containers: [{ image: 'quay.io/cilium/cilium:v1.18.2' }] } },
            },
          },
        ],
      })
    ).toEqual([
      {
        kind: 'DaemonSet',
        namespace: 'kube-system',
        name: 'cilium',
        labels: { a: 'b' },
        images: ['quay.io/cilium/cilium:v1.18.2'],
        ownerGroups: ['example.com'],
        serviceAccount: 'default',
      },
    ]);
  });
});

describe('a project nobody listed', () => {
  const byName = (groups: string[], workloads: Workload[]) =>
    versionOf(project(groups[0], groups), { workloads, releases: [], controllers: [] });

  // Neither tool's CRDs carry a label.
  const flagger = w('Deployment', 'flagger-system/flagger', ['ghcr.io/fluxcd/flagger:1.45.0']);
  const externalDns = w('Deployment', 'cert-manager/external-dns-stack', [
    'registry.k8s.io/external-dns/external-dns:v0.24.0',
  ]);

  it('is found by the program of its name', () => {
    expect(byName(['flagger.app'], [flagger, externalDns])).toEqual({
      version: '1.45.0',
      from: 'the image of Deployment flagger-system/flagger (ghcr.io/fluxcd/flagger:1.45.0)',
    });
    expect(byName(['externaldns.k8s.io'], [flagger, externalDns])?.version).toBe('v0.24.0');
  });

  it('is not mistaken for a neighbour', () => {
    expect(byName(['flagger.app'], [externalDns])).toBeNull();
    expect(
      byName(
        ['flagger.app'],
        [w('Deployment', 'x/y', ['ghcr.io/fluxcd/flagger-loadtester:0.36.0'])]
      )
    ).toBeNull();
    // A topic under a shared domain, not a tool.
    expect(
      byName(['policy.networking.k8s.io'], [w('Deployment', 'x/policy', ['acme/policy:1.0.0'])])
    ).toBeNull();
  });

  it('takes the operator over the servers it runs', () => {
    const server = (owners: string[]) =>
      w('StatefulSet', 'shop/queue', ['bitnami/rabbitmq:4.1.0'], {}, owners);
    const operator = w('Deployment', 'rabbitmq-system/op', [
      'rabbitmqoperator/cluster-operator:2.16.0',
    ]);
    expect(byName(['rabbitmq.com'], [server([]), operator])?.version).toBe('2.16.0');
    // With no operator in sight, its own creations still do not speak for it.
    expect(byName(['rabbitmq.com'], [server(['rabbitmq.com'])])).toBeNull();
  });

  it('never reads Docker’s stock images', () => {
    expect(byName(['k8s.nginx.org'], [w('Deployment', 'shop/nginx', ['nginx:1.27.0'])])).toBeNull();
    expect(
      byName(['k8s.nginx.org'], [w('Deployment', 'a/b', ['docker.io/library/nginx:1.27.0'])])
    ).toBeNull();
  });

  it('reads a workload of its name, but not past a sidecar', () => {
    const odd = 'registry.local/mirror/img-7f3a:v2.0.0';
    expect(byName(['widgets.dev'], [w('Deployment', 'x/widgets-operator', [odd])])?.version).toBe(
      'v2.0.0'
    );
    expect(
      byName(
        ['widgets.dev'],
        [w('Deployment', 'x/widgets', ['a/kube-rbac-proxy:v0.15.0', 'a/main:v2.0.0'])]
      )?.version
    ).toBe('v2.0.0');
  });

  it('still answers when its programs disagree', () => {
    const at = (tag: string, n: number) =>
      w('Deployment', `x${n}/app`, [`ghcr.io/fluxcd/flagger:${tag}`]);
    // The newest of a tie, by number and not by spelling.
    const tie = byName(['flagger.app'], [at('1.9.0', 1), at('1.45.0', 2)]);
    expect(tie?.version).toBe('1.45.0');
    expect(tie?.from).toContain('different versions');
    expect(byName(['flagger.app'], [at('1.45.0-rc.1', 1), at('1.45.0', 2)])?.version).toBe(
      '1.45.0'
    );
    // Otherwise what most of them run.
    expect(
      byName(['flagger.app'], [at('1.45.0', 1), at('1.40.0', 2), at('1.40.0', 3)])?.version
    ).toBe('1.40.0');
  });

  it('does not take a Kubernetes group for a tool', () => {
    expect(
      versionOf(project('Kubernetes', ['apps']), {
        workloads: [w('Deployment', 'x/apps', ['acme/apps:1.0.0'])],
        releases: [],
        controllers: [],
      })
    ).toBeNull();
  });
});

describe('Flux as the backup', () => {
  const release = (over: Partial<HelmReleaseInfo>): HelmReleaseInfo => ({
    namespace: 'cert-manager',
    name: 'external-dns-stack',
    releaseNamespace: 'cert-manager',
    releaseName: 'external-dns-stack',
    chartName: 'external-dns',
    chartVersion: '1.24.0',
    appVersion: '0.24.0',
    ...over,
  });

  it('gives the program’s version, not the chart’s', () => {
    expect(
      versionOf(project('externaldns.k8s.io', ['externaldns.k8s.io']), {
        workloads: [],
        releases: [release({})],
        controllers: [],
      })
    ).toEqual({
      version: '0.24.0',
      from: 'Flux HelmRelease cert-manager/external-dns-stack (chart external-dns 1.24.0)',
    });
  });

  it('follows the labels Flux leaves on CRDs, whatever the chart is called', () => {
    const releases = [release({ namespace: 'a', name: 'b', chartName: 'zzz', appVersion: '' })];
    const tagged = (tags: Record<string, string>) =>
      versionOf(project('banzaicloud.com', ['vault.banzaicloud.com'], [tags]), {
        workloads: [],
        releases,
        controllers: [],
      })?.version;
    expect(
      tagged({ 'helm.toolkit.fluxcd.io/name': 'b', 'helm.toolkit.fluxcd.io/namespace': 'a' })
    ).toBe('1.24.0');
    expect(
      tagged({ 'helm.toolkit.fluxcd.io/name': 'b', 'helm.toolkit.fluxcd.io/namespace': 'other' })
    ).toBeUndefined();
  });

  it('comes after the running program', () => {
    expect(
      versionOf(project('flagger.app', ['flagger.app']), {
        workloads: [w('Deployment', 'f/flagger', ['ghcr.io/fluxcd/flagger:1.45.0'])],
        releases: [release({ chartName: 'flagger', appVersion: '1.44.0' })],
        controllers: [],
      })?.version
    ).toBe('1.45.0');
  });

  it('reads only what is deployed, without the chart’s digest', () => {
    const history = (status: string) => [
      {
        name: 'flagger',
        namespace: 'f',
        status,
        chartName: 'flagger',
        chartVersion: '1.45.0+a442a581eec9',
        appVersion: '1.45.0',
      },
    ];
    const read = helmReleasesOf({
      items: [
        { metadata: { name: 'ok', namespace: 'f' }, status: { history: history('deployed') } },
        { metadata: { name: 'bad', namespace: 'f' }, status: { history: history('failed') } },
        { metadata: { name: 'new', namespace: 'f' } },
      ],
    });
    expect(read.map(r => [r.name, r.chartVersion])).toEqual([['ok', '1.45.0']]);
  });
});

describe('found by who runs the API group', () => {
  const role = (name: string, group: string, resources: string[], verbs = ['get', 'update']) => ({
    metadata: { name },
    rules: [{ apiGroups: [group], resources, verbs }],
  });
  const bind = (roleName: string, namespace: string, name: string) => ({
    roleRef: { kind: 'ClusterRole', name: roleName },
    subjects: [{ kind: 'ServiceAccount', namespace, name }],
  });

  it('takes whoever may write the status, not readers or those allowed everything', () => {
    const controllers = controllersOf(
      {
        items: [
          role('cnpg', 'postgresql.cnpg.io', ['clusters/status']),
          role('vault', 'vault.banzaicloud.com', ['*'], ['*']),
          role('reader', 'postgresql.cnpg.io', ['clusters/status'], ['get', 'list']),
          role('editor', 'postgresql.cnpg.io', ['clusters']),
          role('admin', '*', ['*'], ['*']),
          { metadata: { name: 'empty' }, rules: null },
        ],
      },
      {
        items: [
          bind('cnpg', 'cnpg-system', 'cnpg-manager'),
          bind('vault', 'vault', 'op'),
          bind('reader', 'x', 'reader'),
          bind('editor', 'x', 'editor'),
          bind('admin', 'x', 'admin'),
          bind('empty', 'x', 'empty'),
          {
            roleRef: { kind: 'ClusterRole', name: 'cnpg' },
            subjects: [{ kind: 'User', name: 'me' }],
          },
          { roleRef: { kind: 'ClusterRole', name: 'cnpg' }, subjects: null },
        ],
      }
    );
    expect(controllers).toEqual([
      { group: 'postgresql.cnpg.io', namespace: 'cnpg-system', serviceAccount: 'cnpg-manager' },
      { group: 'vault.banzaicloud.com', namespace: 'vault', serviceAccount: 'op' },
    ]);
  });

  const run = (group: string, controllers: Controller[], workloads: Workload[]) =>
    versionOf(project(group, [group]), { workloads, releases: [], controllers })?.version;
  const by = (group: string, namespace: string, serviceAccount: string): Controller => ({
    group,
    namespace,
    serviceAccount,
  });
  const as = (id: string, serviceAccount: string, ...images: string[]) =>
    w('Deployment', id, images, {}, [], serviceAccount);

  // Tools whose API group and program share no name.
  it.each([
    ['postgresql.cnpg.io', 'ghcr.io/cloudnative-pg/cloudnative-pg:1.28.0', '1.28.0'],
    ['vault.banzaicloud.com', 'ghcr.io/bank-vaults/vault-operator:v1.24.1', 'v1.24.1'],
    ['redis.redis.opstreelabs.in', 'ghcr.io/ot-container-kit/redis-operator:v0.22.0', 'v0.22.0'],
    ['opensearch.opster.io', 'opensearchproject/opensearch-operator:2.8.0', '2.8.0'],
    ['kubevirt.io', 'quay.io/kubevirt/virt-operator:v1.7.0', 'v1.7.0'],
    ['secrets-store.csi.x-k8s.io', 'registry.k8s.io/csi-secrets-store/driver:v1.5.4', 'v1.5.4'],
  ])('%s', (group, image, version) => {
    const others = [
      as('ns/other', 'other', 'acme/other:v9.9.9'),
      as('else/op', 'op', 'acme/x:v8.8.8'),
    ];
    expect(run(group, [by(group, 'ns', 'op')], [...others, as('ns/prog', 'op', image)])).toBe(
      version
    );
  });

  it('settles an operator and its add-ons by what most of them run', () => {
    expect(
      run(
        'kubevirt.io',
        [by('kubevirt.io', 'kubevirt', 'a'), by('kubevirt.io', 'cdi', 'b')],
        [
          as('kubevirt/virt-operator', 'a', 'quay.io/kubevirt/virt-operator:v1.7.0'),
          as('kubevirt/virt-controller', 'a', 'quay.io/kubevirt/virt-controller:v1.7.0'),
          as('cdi/cdi', 'b', 'quay.io/kubevirt/cdi-operator:v1.63.0'),
        ]
      )
    ).toBe('v1.7.0');
  });

  it('does not give a standard its implementer’s version', () => {
    const group = 'gateway.networking.x-k8s.io';
    const cilium = as('kube-system/op', 'op', 'quay.io/cilium/operator-generic:v1.18.2');
    expect(run(group, [by(group, 'kube-system', 'op')], [cilium])).toBeUndefined();
  });
});

describe('projectBadge', () => {
  const badge = (name: string, version: string | null, running: string | null) =>
    projectBadge(
      { name, version, apiVersion: 'v1alpha1' },
      running ? { version: running, from: 'somewhere' } : null
    );

  it('prefers what is recorded, then what is running', () => {
    expect(badge('Kyverno', '3.8.2', 'v1.18.2').label).toBe('3.8.2');
    expect(badge('KubeVela', null, 'v1.11.0').label).toBe('v1.11.0');
    expect(badge('Kubernetes', 'v1.37.0', null).title).toContain('the cluster reports it');
  });

  it('is never blank, whatever the cluster will not say', () => {
    // No label, no program, no Flux, no permission to look.
    const nothing = { workloads: [], releases: [], controllers: [] };
    for (const name of ['mystery.example', 'Gateway API', 'Cilium', 'Kubernetes', 'x']) {
      const { label } = projectBadge(
        { name, version: null, apiVersion: 'v1alpha1' },
        versionOf(project(name, ['mystery.example']), nothing)
      );
      expect(label).toBe('API v1alpha1');
    }
    // An empty label is no version either.
    expect(badge('x', '', null).label).toBe('API v1alpha1');
    // Nor is a program whose image names no release.
    expect(
      versionOf(project('flagger.app', ['flagger.app']), {
        ...nothing,
        workloads: [w('Deployment', 'f/flagger', ['ghcr.io/fluxcd/flagger:latest'])],
      })
    ).toBeNull();
  });

  it('gives EvoCloud’s own CRD the version of the plugin that ships it', () => {
    expect(
      versionOf(project('EvoCloud', ['evocloud.dev']), {
        workloads: [w('Deployment', 'x/y', ['evocloud-dev/other:v9.9.9'])],
        releases: [],
        controllers: [],
      })?.version
    ).toBe(`v${pluginVersion}`);
  });
});
