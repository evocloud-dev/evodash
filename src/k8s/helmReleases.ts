/**
 * What Flux's Helm controller has installed, as far as the Schema Catalog needs
 * it: which release, from which chart, at which version.
 *
 * A HelmRelease keeps the version of the program it installed as well as the
 * chart's own, and the two differ often enough to matter: ExternalDNS chart
 * 1.24.0 installs ExternalDNS 0.24.0.
 */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';

export interface HelmReleaseInfo {
  /** The HelmRelease object itself. */
  namespace: string;
  name: string;
  /** The Helm release it made, which can be named apart from the object. */
  releaseNamespace: string;
  releaseName: string;
  chartName: string;
  /** Without the digest Flux appends for OCI charts (`1.45.0+a442a581eec9`). */
  chartVersion: string;
  /** The program's version, when the chart declares one. */
  appVersion: string;
}

interface RawHelmRelease {
  metadata?: { name?: string; namespace?: string };
  status?: {
    /** Newest first. */
    history?: {
      name?: string;
      namespace?: string;
      status?: string;
      chartName?: string;
      chartVersion?: string;
      appVersion?: string;
    }[];
  };
}

/** The releases that are actually deployed; one that never installed has no version to give. */
export function helmReleasesOf(list: { items?: RawHelmRelease[] } | null): HelmReleaseInfo[] {
  return (list?.items ?? []).flatMap(item => {
    const deployed = item.status?.history?.find(h => h.status === 'deployed');
    if (!deployed) {
      return [];
    }
    return [
      {
        namespace: item.metadata?.namespace ?? '',
        name: item.metadata?.name ?? '',
        releaseNamespace: deployed.namespace ?? '',
        releaseName: deployed.name ?? '',
        chartName: deployed.chartName ?? '',
        chartVersion: (deployed.chartVersion ?? '').split('+')[0],
        appVersion: deployed.appVersion ?? '',
      },
    ];
  });
}

/** Every deployed HelmRelease. Fails on a cluster without Flux; the caller expects that. */
export async function fetchHelmReleases(): Promise<HelmReleaseInfo[]> {
  // The group is asked first for the version it serves, v2 or the older v2beta2.
  const group = await request('/apis/helm.toolkit.fluxcd.io');
  const version = group?.preferredVersion?.version ?? 'v2';
  return helmReleasesOf(await request(`/apis/helm.toolkit.fluxcd.io/${version}/helmreleases`));
}
