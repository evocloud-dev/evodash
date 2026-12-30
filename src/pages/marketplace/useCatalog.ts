/** The apps to show: at once those already known, then what GitHub has now. */
import React from 'react';
import { listedApps, SHIPPED } from '../../k8s/appCatalog';
import { knownCatalog, latestCatalog } from '../../k8s/liveCatalog';

export function useCatalog() {
  const [catalog, setCatalog] = React.useState(() => knownCatalog(SHIPPED));
  const [state, setState] = React.useState<'asking' | 'latest' | 'saved'>('asking');

  React.useEffect(() => {
    let cancelled = false;
    latestCatalog(SHIPPED).then(
      found => {
        if (!cancelled) {
          setCatalog(found);
          setState('latest');
        }
      },
      () => !cancelled && setState('saved')
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const apps = React.useMemo(() => listedApps(catalog.apps), [catalog]);
  return { apps, updated: catalog.updated, state };
}
