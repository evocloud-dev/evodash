/** The clouds, whether each is connected, and what was ordered on them. */
import React from 'react';
import { PROVIDERS } from '../../clouds';
import { Provider } from '../../clouds/types';
import { Connection, connectionOf, homeOf, Source, sourceOf } from '../../k8s/cloudKeys';
import { GitRepository, OCIRepository } from '../../k8s/flux';
import { ordersOf, Terraform } from '../../k8s/orders';
import { isForbidden, isNotFound, ListQuery, queryError } from '../../ui/chrome';

/** `no-controller`: nothing on this cluster can act on an order. */
export type Setup = 'loading' | 'ready' | 'no-controller' | 'forbidden' | 'error';

export interface Cloud {
  provider: Provider;
  /** Null until it is known. */
  connection: Connection | null;
  source: Source | null;
  /** The namespace its key and orders are in. */
  home: string;
  /** This cluster has no Flux, so its key and modules cannot be saved. */
  needsFlux: boolean;
  /** Any other reason it cannot be connected, to say before anybody makes a key. */
  obstacle: string | null;
  /** Things can be ordered on it. */
  usable: boolean;
}

const jsonOf = (query: ListQuery) => (query.items ?? []).map((i: any) => i.jsonData ?? i);

export function useInfrastructure() {
  const terraforms = Terraform.useList() as unknown as ListQuery;
  const packages = OCIRepository.useList() as unknown as ListQuery;
  const repositories = GitRepository.useList() as unknown as ListQuery;

  const orders = React.useMemo(() => ordersOf(jsonOf(terraforms)), [terraforms.items]);
  const sources = React.useMemo(
    () => PROVIDERS.map(p => sourceOf(p, jsonOf(packages), jsonOf(repositories))),
    [packages.items, repositories.items]
  );

  // Without Flux's own kinds there are no modules, which is not an error: the
  // page says so when somebody connects a cloud.
  const isSettled = (query: ListQuery) => !!query.items || !!queryError(query);
  const sourcesKnown = isSettled(packages) && isSettled(repositories);

  const [connections, setConnections] = React.useState<Record<string, Connection>>({});
  const [round, setRound] = React.useState(0);
  const homes = sources.map(source => homeOf(source, sources));
  const homesKey = sourcesKnown ? homes.join(' ') : '';

  React.useEffect(() => {
    if (!homesKey) {
      return undefined;
    }
    let cancelled = false;
    PROVIDERS.forEach((provider, i) =>
      connectionOf(provider, homes[i]).then(
        connection =>
          !cancelled && setConnections(before => ({ ...before, [provider.id]: connection }))
      )
    );
    return () => {
      cancelled = true;
    };
  }, [homesKey, round]);

  const error = queryError(terraforms);
  let setup: Setup = 'ready';
  if (isNotFound(error)) {
    setup = 'no-controller';
  } else if (isForbidden(error)) {
    setup = 'forbidden';
  } else if (error) {
    setup = 'error';
  } else if (!terraforms.items || !sourcesKnown) {
    setup = 'loading';
  }

  const clouds: Cloud[] = PROVIDERS.map((provider, i) => {
    const connection = connections[provider.id] ?? null;
    const source = sources[i];
    return {
      provider,
      connection,
      source,
      home: homes[i],
      needsFlux: !source && isNotFound(queryError(repositories)),
      obstacle: connection?.homeless
        ? `it has no namespace “${homes[i]}”, where the key would be kept`
        : null,
      // Somebody who may not look at the key may still be allowed to order.
      usable:
        setup === 'ready' &&
        !!connection &&
        connection.state !== 'missing' &&
        !!source &&
        !source.problem,
    };
  });

  return {
    clouds,
    orders,
    setup,
    error,
    /** Look again whether the clouds are connected. */
    refresh: React.useCallback(() => setRound(n => n + 1), []),
  };
}
