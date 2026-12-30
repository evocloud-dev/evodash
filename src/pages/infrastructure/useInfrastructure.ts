/** The clouds, the accounts connected on each, and what was ordered on them. */
import React from 'react';
import { PROVIDERS } from '../../clouds';
import { Provider } from '../../clouds/types';
import { Account, Accounts, accountsOf, homeOf, Source, sourceOf } from '../../k8s/cloudKeys';
import { GitRepository, OCIRepository } from '../../k8s/flux';
import { newestOf, ordersOf, Terraform } from '../../k8s/orders';
import { isForbidden, isNotFound, ListQuery, queryError } from '../../ui/chrome';

/** `no-controller`: nothing on this cluster can act on an order. */
export type Setup = 'loading' | 'ready' | 'no-controller' | 'forbidden' | 'error';

export interface Cloud {
  provider: Provider;
  /** Null until they are known. */
  accounts: Account[] | null;
  /** False for somebody who may not list them, so there can be more. */
  complete: boolean;
  source: Source | null;
  /** The namespace its keys and orders are in. */
  home: string;
  /** This cluster has no Flux, so its keys and modules cannot be saved. */
  needsFlux: boolean;
  /** Any other reason it cannot be connected, to say before anybody makes a key. */
  obstacle: string | null;
  /** Things can be ordered on it, with an account. */
  working: boolean;
}

/** Whether things can be ordered on an account. */
export const isUsable = (cloud: Cloud, account: Account | null | undefined): boolean =>
  // Somebody who may not look at the key may still be allowed to order.
  cloud.working && !!account && account.state !== 'missing';

/** What tells accounts of all clouds apart. */
export const accountKey = (provider: Provider, account: string) => `${provider.id}/${account}`;

const jsonOf = (query: ListQuery) => (query.items ?? []).map((i: any) => i.jsonData ?? i);

/** How often orders are read again, in milliseconds. */
const EVERY = 5000;

/**
 * Every order there is. Changes come in as they happen, but on some clusters that
 * stops or never starts, and a state would stay as it was. So they are read again
 * as well. Both write to the one list Headlamp keeps.
 */
function useTerraforms(): ListQuery {
  Terraform.useList({ refetchInterval: EVERY });
  return Terraform.useList() as unknown as ListQuery;
}

export function useInfrastructure() {
  const terraforms = useTerraforms();
  /** Orders as the cluster gave them back after a change made here. */
  const [written, setWritten] = React.useState<any[]>([]);
  const packages = OCIRepository.useList() as unknown as ListQuery;
  const repositories = GitRepository.useList() as unknown as ListQuery;

  const orders = React.useMemo(
    () => ordersOf(newestOf(jsonOf(terraforms), written)),
    [terraforms.items, written]
  );
  const sources = React.useMemo(
    () => PROVIDERS.map(p => sourceOf(p, jsonOf(packages), jsonOf(repositories))),
    [packages.items, repositories.items]
  );

  // Without Flux's own kinds there are no modules, which is not an error: the
  // page says so when somebody connects a cloud.
  const isSettled = (query: ListQuery) => !!query.items || !!queryError(query);
  const sourcesKnown = isSettled(packages) && isSettled(repositories);

  const [found, setFound] = React.useState<Record<string, Accounts>>({});
  /** Saved here, so there even for who may not list them. */
  const [added, setAdded] = React.useState<string[]>([]);
  const [round, setRound] = React.useState(0);
  const homes = sources.map(source => homeOf(source, sources));
  const homesKey = sourcesKnown ? homes.join(' ') : '';
  const usedKey = [...new Set([...orders.map(o => accountKey(o.provider, o.account)), ...added])]
    .sort()
    .join(' ');
  // Asked for once the orders are known, as those say which accounts there are.
  const ordersKnown = isSettled(terraforms);

  React.useEffect(() => {
    if (!homesKey || !ordersKnown) {
      return undefined;
    }
    let cancelled = false;
    PROVIDERS.forEach((provider, i) =>
      accountsOf(
        provider,
        homes[i],
        usedKey
          .split(' ')
          .filter(key => key.startsWith(`${provider.id}/`))
          .map(key => key.slice(provider.id.length + 1))
      ).then(accounts => !cancelled && setFound(before => ({ ...before, [provider.id]: accounts })))
    );
    return () => {
      cancelled = true;
    };
  }, [homesKey, ordersKnown, usedKey, round]);

  // Once they were read, a try that fails is no reason to take them off the page.
  const wasRead = React.useRef(false);
  const problem = queryError(terraforms);
  if (terraforms.items && !problem) {
    wasRead.current = true;
  }
  const error = wasRead.current ? null : problem;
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
    const source = sources[i];
    return {
      provider,
      accounts: found[provider.id]?.accounts ?? null,
      complete: found[provider.id]?.complete ?? true,
      source,
      home: homes[i],
      needsFlux: !source && isNotFound(queryError(repositories)),
      obstacle: found[provider.id]?.homeless
        ? `it has no namespace “${homes[i]}”, where the key would be kept`
        : null,
      working: setup === 'ready' && !!source && !source.problem,
    };
  });

  return {
    clouds,
    orders,
    setup,
    error,
    /** An order was changed here: shown at once, wherever it is on the page. */
    changed: React.useCallback((json: any) => {
      if (json?.metadata?.uid) {
        setWritten(before => [json, ...before.filter(w => w.metadata.uid !== json.metadata.uid)]);
      }
    }, []),
    /** Look again which accounts there are, after saving one or taking it away. */
    refresh: React.useCallback((saved?: string) => {
      if (saved) {
        setAdded(before => [...before, saved]);
      }
      setRound(n => n + 1);
    }, []),
    /** An account was taken away here. */
    forgotten: React.useCallback((gone: string) => {
      setAdded(before => before.filter(key => key !== gone));
      setRound(n => n + 1);
    }, []),
  };
}
