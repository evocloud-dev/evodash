/** One ordered service: how it is doing, how an app connects to it, changing and deleting it. */
import yaml from 'js-yaml';
import React from 'react';
import { deleteService, ServiceOrder, whyWaiting } from '../../k8s/serviceOrders';
import { EvoCloudPalette } from '../../palette';
import { KeyValues } from '../../ui/chrome';
import { DatabaseDetail } from '../databases/DatabaseDetail';
import { ConfirmDelete } from '../selfCheckout/ConfirmDelete';
import { CodeBox, Note, SideButton } from '../selfCheckout/parts';
import { useMayService } from './useMayService';

const EVERY = 5000;

/** Asked for only while it is not running. */
function useWhyWaiting(order: ServiceOrder): string | null {
  const [why, setWhy] = React.useState<string | null>(null);
  const isWaiting = order.state.state !== 'ready' && order.state.state !== 'suspended';
  React.useEffect(() => {
    setWhy(null);
    if (!isWaiting) {
      return undefined;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const found = document.hidden ? undefined : await whyWaiting(order);
      if (!cancelled) {
        if (found !== undefined) {
          setWhy(found);
        }
        timer = setTimeout(look, EVERY);
      }
    };
    look();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [order.key, isWaiting]);
  return why;
}

/** The part of a Deployment that hands an app the login. */
const envOf = ({ service, name, namespace, db }: ServiceOrder) =>
  yaml.dump({
    env: service.settings(name, namespace).map(({ name: called, key, value }) => ({
      name: called,
      ...(key ? { valueFrom: { secretKeyRef: { name: db.secret, key } } } : { value }),
    })),
  });

export function ServicePanel({
  C,
  order,
  isUntended,
  onEdit,
  onDeleted,
}: {
  C: EvoCloudPalette;
  order: ServiceOrder;
  /** Its program is not on this cluster. */
  isUntended: boolean;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const mayChange = useMayService('update', order.service, order.namespace);
  const mayDelete = useMayService('delete', order.service, order.namespace);
  const why = useWhyWaiting(order);
  const isGoing = !!order.db.record.metadata.deletionTimestamp;
  const heading: React.CSSProperties = { margin: '26px 0 10px', fontSize: '13px', fontWeight: 600 };
  const env = envOf(order);
  const known = [
    ...(order.purpose ? [{ k: 'Note', v: order.purpose }] : []),
    ...(order.orderedBy ? [{ k: 'Ordered by', v: order.orderedBy }] : []),
  ];
  return (
    <div>
      {isUntended && (
        <div style={{ marginBottom: '14px' }}>
          <Note C={C} bad>
            {order.service.program.name} is not on this cluster, so nothing is done for this one.
            Install it from the {order.service.name} card.
          </Note>
        </div>
      )}
      {why && !isGoing && (
        <div style={{ marginBottom: '14px' }}>
          <Note C={C}>
            <strong style={{ fontWeight: 600, color: C.text }}>It cannot start yet.</strong> The
            cluster says: {why}
          </Note>
        </div>
      )}
      <DatabaseDetail C={C} db={{ ...order.db, health: order.state }} />

      <h3 style={heading}>Use it in your app</h3>
      <p style={{ margin: '0 0 8px', fontSize: '12.5px', lineHeight: 1.5, color: C.textMuted }}>
        Put this in your app’s Deployment, under its container. It hands over the login without
        anybody seeing the password. Change the names to what your app expects.
      </p>
      <CodeBox C={C} code={env} label={order.name} what="settings" />
      <p style={{ margin: '8px 0 0', fontSize: '12px', color: C.textDim }}>
        Works for apps in the namespace {order.namespace}.
      </p>

      {known.length > 0 && (
        <>
          <h3 style={heading}>The order</h3>
          <KeyValues C={C} rows={known} />
        </>
      )}
      {!isGoing && mayChange && (
        <div style={{ marginTop: '18px' }}>
          <SideButton C={C} does="edit" onClick={onEdit}>
            Edit
          </SideButton>
        </div>
      )}
      {!isGoing && mayDelete && (
        <>
          <h3 style={heading}>Delete</h3>
          <ConfirmDelete
            C={C}
            title={order.name}
            what="All its data is deleted with it, on every copy. This starts at once and cannot be undone. Apps that use it stop working."
            onDelete={() => deleteService(order)}
            onDeleted={onDeleted}
          />
        </>
      )}
    </div>
  );
}
