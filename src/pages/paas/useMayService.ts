/** Whether the signed-in user may do something to a service. Null until it is known. */
import React from 'react';
import { Verb } from '../../k8s/orders';
import { mayService } from '../../k8s/serviceOrders';
import { Service } from '../../services/types';

export function useMayService(verb: Verb, service: Service, namespace?: string): boolean | null {
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    setAllowed(null);
    if (!namespace) {
      return undefined;
    }
    let cancelled = false;
    mayService(verb, service, namespace)
      .catch(() => false)
      .then(yes => !cancelled && setAllowed(yes));
    return () => {
      cancelled = true;
    };
  }, [verb, service, namespace]);
  return allowed;
}
