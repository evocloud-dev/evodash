/** The form to order a service, or to change one. */
import React from 'react';
import { blankForm } from '../../clouds/form';
import { Form } from '../../clouds/types';
import { findRoom, questionsOf, Room } from '../../k8s/room';
import {
  changeService,
  formNow,
  placeService,
  serviceObjects,
  ServiceOrder,
} from '../../k8s/serviceOrders';
import { EvoCloudPalette } from '../../palette';
import { Service } from '../../services/types';
import { Loading } from '../../ui/chrome';
import { OrderSheet } from '../selfCheckout/OrderSheet';
import { explain, Note } from '../selfCheckout/parts';
import { useMayService } from './useMayService';

/** Leaves room for what the programs put behind it in the names of pods. */
const LONGEST = 30;

export function ServiceForm({
  C,
  service,
  serves,
  orders,
  draft,
  editing,
  onChange,
  onDone,
}: {
  C: EvoCloudPalette;
  service: Service;
  /** Whether its program looks after a namespace. */
  serves: (namespace: string) => boolean;
  orders: ServiceOrder[];
  /** What was filled in so far. Kept by the page, so closing the panel does not lose it. */
  draft: Form;
  /** The one being changed. */
  editing?: ServiceOrder;
  onChange: (patch: Form) => void;
  onDone: (key: string) => void;
}) {
  const [room, setRoom] = React.useState<Room | null>(null);
  /** As it is on the cluster, when changing it. */
  const [before, setBefore] = React.useState<Form | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    Promise.all([findRoom(), editing ? formNow(editing) : null]).then(
      ([found, now]) => {
        if (!cancelled) {
          setBefore(now);
          setRoom(found);
        }
      },
      err => !cancelled && setError(explain(err))
    );
    return () => {
      cancelled = true;
    };
    // Read once, when the form opens: it must not change under somebody's hands.
  }, []);

  const fields = room && questionsOf(service, room, serves, before);
  const form: Form = { ...(before ?? (fields ? blankForm({ fields }) : {})), ...draft };
  const allowed = useMayService(
    editing ? 'update' : 'create',
    service,
    editing?.namespace ?? form.namespace
  );

  if (error) {
    return (
      <Note C={C} bad>
        {error}
      </Note>
    );
  }
  if (!fields) {
    return <Loading C={C}>{editing ? 'Reading how it is now' : 'Looking at this cluster'}</Loading>;
  }

  const { memory, disk } = service.needs(form);
  const isKnown = memory > 0 && disk > 0;
  return (
    <OrderSheet
      C={C}
      asks={{ fields }}
      longest={LONGEST}
      form={form}
      context={{
        before,
        others: orders
          .filter(o => o.service === service && o.namespace === form.namespace)
          .map(({ name }) => ({ name })),
      }}
      allowed={allowed}
      notes={[
        ...(isKnown
          ? [`It takes ${Math.round(memory * 10) / 10} GB of memory and ${disk} GB of disk in all.`]
          : []),
        ...(editing
          ? ['Copies restart one by one when the size changes. With one copy it is away meanwhile.']
          : [
              ...service.beforeOrdering(form),
              'No backups are made. If the data matters, make your own.',
            ]),
      ]}
      footer={editing ? 'This starts at once.' : 'It is created at once, inside this cluster.'}
      objects={() => serviceObjects(service, form, null)}
      onChange={onChange}
      onSubmit={async () => {
        if (editing && before) {
          await changeService(editing, before, form);
          onDone(editing.key);
        } else {
          await placeService(service, form);
          onDone(`${service.id}/${form.namespace}/${form.name}`);
        }
      }}
    />
  );
}
