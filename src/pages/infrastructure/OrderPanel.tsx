/** One order: where it stands, the yes it waits for, what came of it, and its end. */
import React from 'react';
import { Result } from '../../clouds/types';
import { readyTone } from '../../k8s/conditions';
import {
  approve,
  ATTEMPTS,
  cancel,
  lastFailure,
  Order,
  ORDER_TONE,
  outputsOf,
  planText,
  resultOf,
  retry,
} from '../../k8s/orders';
import { EvoCloudPalette } from '../../palette';
import { Code, CopyButton, GhostButton, KeyValues, Loading, MONO, Pill } from '../../ui/chrome';
import { download } from '../../ui/listView';
import { ConfirmDelete } from '../selfCheckout/ConfirmDelete';
import { explain, MainButton, Note } from '../selfCheckout/parts';
import { useMay } from './useMay';

/** Something is being done about it, without anybody having to. */
export const isMoving = ({ state }: Order) => state === 'working' || state === 'removing';

const NEXT: Record<Order['state'], string> = {
  approval: 'Administrator approval is required before provisioning can begin.',
  working: 'Provisioning is in progress. This may take a few minutes. The page will refresh automatically.',
  ready: 'Ready. Your resource is available for use.',
  failed: 'Failed. The resource could not be created or updated.',
  removing: 'Deleting… Your resource is being removed.',
};

/** What happens after a failure: another try by itself, or nothing until somebody asks. */
function afterFailure({ failures, limit, stopped, exists }: Order): string {
  if (stopped) {
    return `It failed ${failures === 1 ? 'once' : `${failures} times`}, so it stopped trying.${
      exists ? ' After a failure, existing resources remain unchanged.' : ''
    }`;
  }
  if (failures && limit !== null) {
    const left = limit - failures;
    return `The system will automatically retry in about a minute. ${left} ${
      left === 1 ? 'try' : 'tries'
    } left.`;
  }
  return failures
    ? 'It keeps trying every minute, without end.'
    : 'It could not be started on this cluster. It tries again by itself.';
}

export function OrderPanel({
  C,
  order,
  users,
  connected,
  onEdit,
  onDeleted,
}: {
  C: EvoCloudPalette;
  order: Order;
  /** Orders that were made from this one. */
  users: Order[];
  /** The cloud still has its key, without which nothing can be deleted there. */
  connected: boolean;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { provider, resource } = order;
  const mayChange = useMay('update', order.namespace);
  const isChange = order.state === 'approval' && order.exists;
  const heading: React.CSSProperties = { margin: '26px 0 10px', fontSize: '13px', fontWeight: 600 };
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <Pill {...readyTone(C, ORDER_TONE[order.state])} busy={isMoving(order)}>
          {order.label}
        </Pill>
        <span style={{ fontSize: '13px', color: C.textMuted }}>
          {isChange
            ? 'Administrator approval is required before provisioning can begin.'
            : order.state === 'failed'
            ? afterFailure(order)
            : NEXT[order.state]}
        </span>
      </div>

      {order.state === 'approval' && (
        // Keyed on the version, so a changed order starts with a fresh button.
        <Approval C={C} order={order} key={order.json.metadata.resourceVersion} />
      )}
      {order.state === 'failed' || order.lock ? (
        <Failure C={C} order={order} />
      ) : (
        order.message && (
          <div style={{ marginTop: '14px' }}>
            <Note C={C}>{order.message}</Note>
          </div>
        )
      )}
      {order.state === 'ready' && !!resource.results?.length && (
        <>
          <h3 style={heading}>What you got</h3>
          <Results C={C} order={order} results={resource.results} />
        </>
      )}

      <h3 style={heading}>Order Details</h3>
      {!order.form && (
        <div style={{ marginBottom: '12px' }}>
          <Note C={C}>
            This order was changed outside this page. Below is what it says now, as it is.
          </Note>
        </div>
      )}
      <KeyValues
        C={C}
        rows={[
          { k: 'Cloud', v: provider.name },
          ...order.facts,
          ...(order.purpose ? [{ k: 'Note', v: order.purpose }] : []),
          ...(order.orderedBy ? [{ k: 'Ordered by', v: order.orderedBy }] : []),
          ...(order.approvedBy ? [{ k: 'Approved by', v: order.approvedBy }] : []),
          { k: 'Ordered on', v: new Date(order.created).toLocaleString() },
        ]}
      />
      {!order.form && <Text C={C}>{JSON.stringify(order.json.spec?.values ?? null, null, 2)}</Text>}
      {order.form && order.state !== 'removing' && mayChange && (
        <div style={{ marginTop: '14px' }}>
          <GhostButton C={C} onClick={onEdit}>
            Edit
          </GhostButton>
        </div>
      )}

      {order.state !== 'removing' && (
        <>
          <h3 style={heading}>{order.untouched ? 'Cancel or Reject Order' : 'Delete'}</h3>
          <Delete C={C} order={order} users={users} connected={connected} onDeleted={onDeleted} />
        </>
      )}
    </div>
  );
}

const Text = ({ C, children }: { C: EvoCloudPalette; children: string }) => (
  <pre
    style={{
      margin: '10px 0 0',
      padding: '12px',
      maxHeight: '340px',
      overflow: 'auto',
      background: C.surfaceDeep,
      border: `1px solid ${C.border}`,
      borderRadius: '8px',
      fontFamily: MONO,
      fontSize: '11.5px',
      lineHeight: 1.45,
      color: C.textValue,
    }}
  >
    {children}
  </pre>
);

function Approval({ C, order }: { C: EvoCloudPalette; order: Order }) {
  const allowed = useMay('patch', order.namespace);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Undefined until it was looked for; null when there is none to show. */
  const [plan, setPlan] = React.useState<string | null | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    planText(order).then(text => !cancelled && setPlan(text));
    return () => {
      cancelled = true;
    };
  }, [order.key]);

  const yes = async () => {
    setBusy(true);
    setError(null);
    try {
      await approve(order);
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px' }}>
      {allowed && (
        <Note C={C}>
          <ul style={{ margin: 0, paddingLeft: '16px' }}>
            {order.exists && (
              <li>This changes something that is in use. It may restart, or be replaced.</li>
            )}
            {order.form ? (
              order.resource.beforeApproving(order.form).map(line => <li key={line}>{line}</li>)
            ) : (
              <li>This order was changed outside this page. Read it before you approve it.</li>
            )}
          </ul>
        </Note>
      )}
      {plan === undefined && <Loading C={C}>Reading what will be done</Loading>}
      {plan && (
        <details style={{ fontSize: '12.5px', color: C.textMuted }}>
          <summary style={{ cursor: 'pointer' }}>See exactly what will be done</summary>
          <Text C={C}>{plan}</Text>
        </details>
      )}
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      {allowed && (
        <div>
          <MainButton C={C} busy={busy} onClick={yes}>
            {busy ? 'Approving' : 'Approve'}
          </MainButton>
        </div>
      )}
    </div>
  );
}

/** Why it failed, and the button that tries it again. */
function Failure({ C, order }: { C: EvoCloudPalette; order: Order }) {
  const allowed = useMay('patch', order.namespace);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Undefined until it was looked for; null when it can no longer be read. */
  const [found, setFound] = React.useState<string | null | undefined>(undefined);
  const why = order.message ?? found;
  const isUntold = !order.message && !order.lock;

  React.useEffect(() => {
    if (!isUntold) {
      return undefined;
    }
    let cancelled = false;
    lastFailure(order).then(text => !cancelled && setFound(text));
    return () => {
      cancelled = true;
    };
  }, [order.key, isUntold]);

  const again = async () => {
    setBusy(true);
    setError(null);
    try {
      await retry(order);
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '14px' }}>
      {order.lock ? (
        <Note C={C} bad>
          An earlier try was cut off halfway, for example by a restart, and left a lock behind.
          Every new try fails on it. Retry takes the lock away first.
        </Note>
      ) : why === undefined ? (
        <Loading C={C}>Reading why it failed</Loading>
      ) : (
        <Note C={C} bad>
          <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {why ?? 'The reason can no longer be read. Retry to find out.'}
          </span>
        </Note>
      )}
      {order.lock && order.message && (
        <details style={{ fontSize: '12.5px', color: C.textMuted }}>
          <summary style={{ cursor: 'pointer' }}>See the exact error</summary>
          <Text C={C}>{order.message}</Text>
        </details>
      )}
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      {allowed && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <MainButton C={C} busy={busy} onClick={again}>
            {busy ? 'Starting' : 'Retry'}
          </MainButton>
          {order.state !== 'removing' && (
            <span style={{ fontSize: '12.5px', color: C.textMuted }}>
              Starts over {order.state === 'failed' ? 'now' : 'once this try has failed'}, with{' '}
              {ATTEMPTS} new tries.
            </span>
          )}
        </div>
      )}
      {allowed === false && (
        <span style={{ fontSize: '12.5px', color: C.textMuted }}>
          You may not retry orders on this cluster. Ask an admin.
        </span>
      )}
    </div>
  );
}

function Results({ C, order, results }: { C: EvoCloudPalette; order: Order; results: Result[] }) {
  const files = results.filter(r => r.file);
  const values = results.filter(r => !r.file);
  const [found, setFound] = React.useState<{ result: Result; value: string }[] | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (values.length === 0) {
      // A key is read when somebody asks for it, not for being on this page.
      setFound([]);
      return undefined;
    }
    let cancelled = false;
    outputsOf(order)
      .then(outputs => {
        if (!cancelled) {
          const all = values.map(result => ({ result, value: resultOf(outputs, result) }));
          setFound(all.filter(({ value }) => value));
        }
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [order.key, order.json.metadata.resourceVersion]);

  if (failed) {
    return (
      <p style={{ margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: C.textMuted }}>
        You may not read this, or it is not there yet. It is in the Secret{' '}
        <Code>{order.name}-outputs</Code> in <Code>{order.namespace}</Code>.
      </p>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {!found && <Loading C={C}>Reading the details</Loading>}
      {(found ?? []).map(({ result, value }) => (
        <div
          key={result.output}
          style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px' }}
        >
          <span style={{ minWidth: '84px', color: C.textMuted }}>{result.label}</span>
          <Code>{value}</Code>
          <CopyButton C={C} value={value} label={order.title} what={result.label} />
        </div>
      ))}
      {files.map(result => (
        <FileButton key={result.output} C={C} order={order} result={result} />
      ))}
    </div>
  );
}

function FileButton({ C, order, result }: { C: EvoCloudPalette; order: Order; result: Result }) {
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const get = async () => {
    setError(null);
    setBusy(true);
    try {
      const text = resultOf(await outputsOf(order), result);
      if (!text) {
        throw new Error('It is not there yet. Try again in a moment.');
      }
      // OpenSSH refuses a key without a line break at its end.
      download(`${order.title}.${result.file}`, `${text.trimEnd()}\n`, 'text/plain');
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div>
        <MainButton C={C} busy={busy} onClick={get}>
          Download: {result.label}
        </MainButton>
      </div>
      <span style={{ fontSize: '12px', lineHeight: 1.5, color: C.textDim }}>
        Keep this file private. Anyone with a copy can gain access.
      </span>
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
    </div>
  );
}

function Delete({
  C,
  order,
  users,
  connected,
  onDeleted,
}: {
  C: EvoCloudPalette;
  order: Order;
  users: Order[];
  connected: boolean;
  onDeleted: () => void;
}) {
  const allowed = useMay('delete', order.namespace);
  const { resource, provider } = order;
  const words: React.CSSProperties = {
    margin: 0,
    fontSize: '12.5px',
    lineHeight: 1.55,
    color: C.textMuted,
  };

  if (allowed === false) {
    return <p style={words}>You may not delete orders on this cluster. Ask an admin.</p>;
  }
  if (!order.untouched && !connected) {
    return (
      <p style={words}>
        {provider.name} is not connected, so this cannot be deleted there. Connect it again first.
      </p>
    );
  }
  if (users.length && !resource.outlived) {
    return (
      <p style={words}>
        This is in use. First delete what was made from it:{' '}
        {users.map(u => `${u.title} (${u.resource.name})`).join(', ')}.
      </p>
    );
  }

  return (
    <ConfirmDelete
      C={C}
      title={order.title}
      what={
        order.untouched
          ? 'No resources have been created yet.'
          : `${resource.beforeDeleting} No approval is required, and this action cannot be undone.`
      }
      isHarmless={order.untouched}
      onDelete={() => cancel(order)}
      onDeleted={onDeleted}
    />
  );
}
