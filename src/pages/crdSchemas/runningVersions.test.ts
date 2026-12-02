import { describe, expect, it, vi } from 'vitest';
import { Workload, workloadsOf } from '../../k8s/workloads';
import { imagePath, imageVersion, runningVersionOf, runningVersions } from './runningVersions';

// workloads.ts fetches through Headlamp, which does not load outside the app.
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn() }));

const w = (
  kind: Workload['kind'],
  id: string,
  images: string[],
  labels: Record<string, string> = {}
): Workload => {
  const [namespace, name] = id.split('/');
  return { kind, namespace, name, images, labels };
};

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
    expect(imageVersion('nginx:1.27-alpine')).toBeNull();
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

  it('takes images naming the project only when they agree', () => {
    const agree = [
      w('Deployment', 'lh/a', ['longhornio/longhorn-ui:v1.9.0']),
      w('DaemonSet', 'lh/b', ['longhornio/longhorn-engine:v1.9.0']),
    ];
    expect(runningVersionOf('Longhorn', agree)?.version).toBe('v1.9.0');

    const kubescape = [
      w('Deployment', 'kubescape/kubescape', ['quay.io/kubescape/kubescape:v4.0.14']),
      w('Deployment', 'kubescape/operator', ['quay.io/kubescape/operator:v0.2.172']),
    ];
    expect(runningVersionOf('Kubescape', kubescape)).toBeNull();
  });

  it('answers nothing for a project with no program on the cluster', () => {
    expect(
      runningVersionOf('EvoCloud', [w('Deployment', 'shop/web', ['nginx:1.27-alpine'])])
    ).toBeNull();
  });
});

describe('runningVersions', () => {
  it('leaves out the projects it cannot answer for', () => {
    const map = runningVersions(
      ['KubeVela', 'EvoCloud'],
      [w('Deployment', 'vela-system/vela-core', ['oamdev/vela-core:v1.11.0'])]
    );
    expect(Array.from(map.keys())).toEqual(['KubeVela']);
  });
});

describe('workloadsOf', () => {
  it('keeps name, labels and container images', () => {
    expect(
      workloadsOf('DaemonSet', {
        items: [
          {
            metadata: { name: 'cilium', namespace: 'kube-system', labels: { a: 'b' } },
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
      },
    ]);
  });
});
