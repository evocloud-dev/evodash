/**
 * What the cluster runs, for marking the apps it already has.
 *
 * The catalog needs no cluster, so the page never waits for this: apps are
 * shown at once and the marks arrive when they do.
 */
import React from 'react';
import { fetchWorkloads, Workload } from '../../k8s/workloads';

export function useInstalled(cluster: string) {
  const [state, setState] = React.useState<{
    workloads: Workload[] | null;
    error: string | null;
    loading: boolean;
  }>({ workloads: null, error: null, loading: true });

  React.useEffect(() => {
    let cancelled = false;
    setState({ workloads: null, error: null, loading: true });
    fetchWorkloads()
      .then(workloads => !cancelled && setState({ workloads, error: null, loading: false }))
      .catch(
        err =>
          !cancelled &&
          setState({ workloads: null, error: err?.message || String(err), loading: false })
      );
    return () => {
      cancelled = true;
    };
  }, [cluster]);

  return state;
}
