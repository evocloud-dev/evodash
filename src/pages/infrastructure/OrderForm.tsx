/** The form to order something on a cloud, or to change it. */
import React from 'react';
import { longestName } from '../../clouds/form';
import { Form, Provider, Resource } from '../../clouds/types';
import { change, Modules, Order, orderOf, place } from '../../k8s/orders';
import { EvoCloudPalette } from '../../palette';
import { OrderSheet } from '../selfCheckout/OrderSheet';
import { useMay } from './useMay';

export function OrderForm({
  C,
  provider,
  resource,
  modules,
  orders,
  form,
  editing,
  onChange,
  onDone,
  onOrderOther,
}: {
  C: EvoCloudPalette;
  provider: Provider;
  resource: Resource;
  modules: Modules;
  /** Everything ordered on this cloud. */
  orders: Order[];
  form: Form;
  /** The order being changed. */
  editing?: Order;
  onChange: (patch: Form) => void;
  onDone: (key: string) => void;
  onOrderOther: (resource: string) => void;
}) {
  return (
    <OrderSheet
      C={C}
      asks={resource}
      longest={longestName(provider, resource)}
      form={form}
      context={{
        before: editing?.form ?? null,
        others: orders
          .filter(o => o.resource.id === resource.id && o.key !== editing?.key && o.form)
          .map(o => o.form!),
      }}
      allowed={useMay(editing ? 'update' : 'create', modules.namespace)}
      notes={
        editing
          ? ['Nothing changes until somebody approves it. The thing may restart then.']
          : resource.beforeApproving(form)
      }
      footer="Nothing is created or charged until somebody approves it."
      aside={
        <a
          href={provider.prices}
          target="_blank"
          rel="noreferrer noopener"
          style={{ fontSize: '12.5px', color: C.link }}
        >
          Prices at {provider.name} ↗
        </a>
      }
      objects={() => [orderOf(provider, resource, form, modules, null)]}
      onChange={onChange}
      onSubmit={async () => {
        if (editing) {
          await change(editing, form);
          onDone(editing.key);
        } else {
          onDone(await place(provider, resource, form, modules));
        }
      }}
      picking={{ provider, orders, onOrderOther }}
    />
  );
}
