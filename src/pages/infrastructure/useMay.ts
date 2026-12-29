/** Whether the signed-in user may do something here. Null until it is known. */
import React from 'react';
import { may, Verb } from '../../k8s/orders';

export function useMay(
  verb: Verb,
  namespace: string,
  what?: 'terraforms' | 'secrets'
): boolean | null {
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    may(verb, namespace, what)
      .catch(() => false)
      .then(yes => !cancelled && setAllowed(yes));
    return () => {
      cancelled = true;
    };
  }, [verb, namespace, what]);
  return allowed;
}
