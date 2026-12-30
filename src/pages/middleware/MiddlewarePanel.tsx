/** One order: how it is doing, how to use it, changing and deleting it. */
import React from 'react';
import { readyTone } from '../../k8s/conditions';
import { deleteOrder } from '../../middleware/orders';
import { Around, MiddlewareOrder } from '../../middleware/types';
import { EvoCloudPalette } from '../../palette';
import { KeyValue, KeyValues, Pill } from '../../ui/chrome';
import { ConfirmDelete } from '../selfCheckout/ConfirmDelete';
import { Note, SideButton } from '../selfCheckout/parts';
import { useMayOrder } from './useMayOrder';

const EVERY = 5000;

/** Asked for only while it does not work. */
function useWhyNotYet(order: MiddlewareOrder): string | null {
  const [why, setWhy] = React.useState<string | null>(null);
  const isWaiting = !!order.kind.whyNotYet && order.state.state !== 'ready' && !order.isGoing;
  const latest = React.useRef(order);
  latest.current = order;
  React.useEffect(() => {
    setWhy(null);
    if (!isWaiting) {
      return undefined;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const found = document.hidden
        ? undefined
        : await latest.current.kind.whyNotYet!(latest.current);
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

export function MiddlewarePanel({
  C,
  order,
  around,
  about,
  usage,
  onEdit,
  onDeleted,
}: {
  C: EvoCloudPalette;
  order: MiddlewareOrder;
  around: Around;
  about: KeyValue[];
  usage: React.ReactNode;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { kind, state, isGoing } = order;
  const mayChange = useMayOrder('update', kind, order.namespace);
  const mayDelete = useMayOrder('delete', kind, order.namespace);
  const why = useWhyNotYet(order);
  const reason = state.state === 'ready' || isGoing ? null : why ?? state.message;
  const heading: React.CSSProperties = { margin: '26px 0 10px', fontSize: '13px', fontWeight: 600 };

  return (
    <div>
      <Pill {...readyTone(C, state.state)} busy={state.state === 'reconciling'}>
        {state.label}
      </Pill>
      {reason && (
        <div style={{ marginTop: '12px' }}>
          <Note C={C} bad={state.state === 'failed'}>
            {reason}
            {kind.id === 'certificates' &&
              state.state === 'failed' &&
              ' cert-manager tries again by itself, at first after an hour.'}
          </Note>
        </div>
      )}
      <div style={{ marginTop: '16px' }}>
        <KeyValues
          C={C}
          rows={[
            ...about,
            { k: 'Namespace', v: order.namespace },
            ...(order.purpose ? [{ k: 'Note', v: order.purpose }] : []),
            ...(order.orderedBy ? [{ k: 'Ordered by', v: order.orderedBy }] : []),
          ]}
        />
      </div>

      <h3 style={heading}>How to use it</h3>
      {usage}

      {!isGoing && mayChange && (
        <div style={{ marginTop: '22px' }}>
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
            what={kind.deleting(order, around)}
            onDelete={() => deleteOrder(order)}
            onDeleted={onDeleted}
          />
        </>
      )}
    </div>
  );
}
