/** What was ordered on the Middleware page, and what the cluster has for it. */
import { K8s } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { MIDDLEWARE } from '../../middleware';
import { Certificate, findIssuers, Issuer } from '../../middleware/certificates';
import { DaprComponent } from '../../middleware/daprConnectors';
import { DnsEndpoint } from '../../middleware/dnsRecords';
import { ListQuery } from '../../ui/chrome';
import { useDatabases } from '../databases/useDatabases';
import { usePrograms } from '../paas/usePrograms';
import { OrdersHere } from '../selfCheckout/OrdersPage';
import { useOrders } from '../selfCheckout/useOrders';

const EVERY = 5000;

const NEEDS = MIDDLEWARE.flatMap(({ needs }) => needs ?? []);

/** The issuers that can sign a certificate, looked at again until all of them can. */
function useIssuers(isThere: boolean) {
  const [issuers, setIssuers] = React.useState<Issuer[] | null | undefined>(undefined);
  const look = React.useCallback(async () => setIssuers(await findIssuers()), []);
  // One that is being set up works by itself after a moment.
  const isSettled = issuers === null || (!!issuers?.length && issuers.every(i => i.isReady));
  React.useEffect(() => {
    if (!isThere || isSettled) {
      return undefined;
    }
    look();
    const timer = setInterval(() => !document.hidden && look(), EVERY);
    return () => clearInterval(timer);
  }, [isThere, isSettled, look]);
  return { issuers, look };
}

export interface MiddlewareHere extends OrdersHere {
  /** Undefined until it is known, null where the user may not look. */
  issuers: Issuer[] | null | undefined;
  /** Read the issuers again. */
  lookForIssuers: () => Promise<void>;
}

export function useMiddleware(): MiddlewareHere {
  const programs = usePrograms(NEEDS);
  const { databases, loading: isLoadingServices } = useDatabases();
  const { found } = programs;

  // In the order of MIDDLEWARE, the same on every render.
  const lists: Record<string, ListQuery> = {
    certificates: Certificate.useList() as unknown as ListQuery,
    'dns-records': DnsEndpoint.useList() as unknown as ListQuery,
    'dapr-connectors': DaprComponent.useList() as unknown as ListQuery,
    'grafana-dashboard': K8s.ResourceClasses.ConfigMap.useList({
      labelSelector: 'evocloud.dev/service=grafana-dashboard',
    }) as unknown as ListQuery,
  };

  const { around, ...read } = useOrders(
    MIDDLEWARE,
    lists,
    found,
    isLoadingServices ? null : databases
  );

  const certManager = found?.programs.certificates;
  const { issuers, look } = useIssuers(!!certManager && certManager.state !== 'missing');

  return { programs, around, issuers, lookForIssuers: look, ...read };
}
