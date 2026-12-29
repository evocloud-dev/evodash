/** What was ordered of some kinds, from the watched list of each. */
import React from 'react';
import { Database } from '../../k8s/databases';
import { serviceOrdersOf } from '../../k8s/serviceOrders';
import { FoundPrograms } from '../../k8s/servicePrograms';
import { ordersOf } from '../../middleware/orders';
import { Middleware } from '../../middleware/types';
import { isNotFound, itemsOf, ListQuery, queryError } from '../../ui/chrome';
import { OrdersHere } from './OrdersPage';

export function useOrders(
  /** Always the same ones. */
  kinds: Middleware[],
  /** By the id of the kind. */
  lists: Record<string, ListQuery>,
  programs: FoundPrograms | null,
  /** Null until they are known. */
  databases: Database[] | null
): Omit<OrdersHere, 'programs'> {
  const services = React.useMemo(() => databases && serviceOrdersOf(databases), [databases]);
  const around = React.useMemo(() => ({ programs, services }), [programs, services]);
  const items = kinds.map(({ id }) => lists[id].items);
  const orders = React.useMemo(
    () =>
      kinds
        .flatMap(kind =>
          ordersOf(
            kind,
            itemsOf(lists[kind.id]).map((i: any) => i.jsonData ?? i),
            around
          )
        )
        .sort((a, b) => b.created.localeCompare(a.created)),
    [...items, around]
  );
  const errors = kinds.map(({ id, name }) => ({ what: name, error: queryError(lists[id]) }));
  return {
    around,
    orders,
    loading: kinds.some(({ id }, i) => !lists[id].items && !errors[i].error),
    unreadable: errors.filter(({ error }) => error && !isNotFound(error)),
  };
}
