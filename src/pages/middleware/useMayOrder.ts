/** Whether the signed-in user may do something to an order. Null until it is known. */
import React from 'react';
import { Verb } from '../../k8s/orders';
import { mayOrder } from '../../middleware/orders';
import { Middleware } from '../../middleware/types';

export function useMayOrder(verb: Verb, kind: Middleware, namespace?: string): boolean | null {
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    setAllowed(null);
    if (!namespace) {
      return undefined;
    }
    let cancelled = false;
    mayOrder(verb, kind, namespace)
      .catch(() => false)
      .then(yes => !cancelled && setAllowed(yes));
    return () => {
      cancelled = true;
    };
  }, [verb, kind, namespace]);
  return allowed;
}
