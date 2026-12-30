/** The form to order anything on the Middleware page, or to change it. */
import React from 'react';
import { blankForm } from '../../clouds/form';
import { Form } from '../../clouds/types';
import {
  changeOrder,
  formOf,
  keyOf,
  namespaceIn,
  placeOrder,
  previewOf,
} from '../../middleware/orders';
import { Around, Asked, Middleware, MiddlewareOrder } from '../../middleware/types';
import { EvoCloudPalette } from '../../palette';
import { Loading } from '../../ui/chrome';
import { OrderSheet } from '../selfCheckout/OrderSheet';
import { explain, Note } from '../selfCheckout/parts';
import { useMayOrder } from './useMayOrder';

export function MiddlewareForm({
  C,
  kind,
  around,
  orders,
  draft,
  editing,
  onChange,
  onDone,
}: {
  C: EvoCloudPalette;
  kind: Middleware;
  around: Around;
  orders: MiddlewareOrder[];
  /** What was filled in so far. Kept by the page, so closing the panel does not lose it. */
  draft: Form;
  /** The one being changed. */
  editing?: MiddlewareOrder;
  onChange: (patch: Form) => void;
  onDone: (key: string) => void;
}) {
  const [asked, setAsked] = React.useState<Asked | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Both as they were when the form opened: they must not change under somebody's hands.
  const [before] = React.useState(() => (editing ? formOf(editing) : null));
  React.useEffect(() => {
    let cancelled = false;
    kind.ask(around, editing).then(
      found => !cancelled && setAsked(found),
      err => !cancelled && setError(explain(err))
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const form: Form = { ...(before ?? (asked ? blankForm(asked) : {})), ...draft };
  const namespace = editing?.namespace ?? (asked ? namespaceIn(kind, form) : undefined);
  const allowed = useMayOrder(editing ? 'update' : 'create', kind, namespace);
  if (error) {
    return (
      <Note C={C} bad>
        {error}
      </Note>
    );
  }
  if (!asked) {
    return <Loading C={C}>Looking at this cluster</Loading>;
  }

  return (
    <OrderSheet
      C={C}
      asks={{
        fields: [...asked.fields, ...(asked.more?.(form) ?? [])],
        nameHint: kind.nameHint,
      }}
      longest={kind.longest}
      form={form}
      context={{
        before,
        others: orders.filter(o => o.kind === kind && o.namespace === namespace),
      }}
      allowed={allowed}
      notes={asked.notes(form)}
      footer={editing ? 'This starts at once.' : 'It is made at once, inside this cluster.'}
      objects={() => previewOf(kind, form)}
      onChange={onChange}
      onSubmit={async () => {
        if (editing && before) {
          await changeOrder(editing, before, form);
          onDone(editing.key);
        } else {
          await placeOrder(kind, form);
          onDone(keyOf(kind, form));
        }
      }}
    />
  );
}
