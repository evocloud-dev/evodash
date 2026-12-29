/**
 * OpenCost's figures for the Costs page, read once per period and kept.
 *
 * Reading them is slow, since OpenCost works a period out day by day each time
 * it is asked, and they move by the hour. So a period already read is shown
 * straight away when it is picked again, until Refresh asks anew.
 */
import React from 'react';
import {
  CostReport,
  fetchPriceSource,
  fetchReport,
  fetchWorkloads,
  findOpenCost,
  OpenCostAt,
  PriceSource,
  Spender,
} from '../../k8s/opencost';
import { isForbidden } from '../../ui/chrome';

export interface Snapshot {
  at: OpenCostAt;
  report: CostReport;
  prices: PriceSource;
  readAt: number;
}

export type Phase = 'loading' | 'ready' | 'not-installed' | 'forbidden' | 'not-answering' | 'error';

const snapshots = new Map<string, Snapshot>();

const messageOf = (err: any): string => err?.message || String(err);

/** What the API server says of a Service that is there with nothing behind it. */
function isNotAnswering(err: any): boolean {
  return (
    [502, 503, 504].includes(err?.status) ||
    /no endpoints available|connection refused|error trying to reach service/i.test(messageOf(err))
  );
}

async function read(period: string): Promise<Snapshot | null> {
  const at = await findOpenCost();
  if (!at) {
    return null;
  }
  const [report, prices] = await Promise.all([fetchReport(at, period), fetchPriceSource(at)]);
  return { at, report, prices, readAt: Date.now() };
}

export function useCosts(cluster: string, period: string) {
  const key = `${cluster}/${period}`;
  const [nonce, setNonce] = React.useState(0);
  const [state, setState] = React.useState<{
    key: string;
    phase: Phase;
    error: string | null;
    fetching: boolean;
  }>({ key, phase: 'loading', error: null, fetching: true });
  const asked = React.useRef(0);

  React.useEffect(() => {
    const kept = snapshots.has(key);
    const again = asked.current !== nonce;
    asked.current = nonce;
    if (kept && !again) {
      setState({ key, phase: 'ready', error: null, fetching: false });
      return;
    }
    let cancelled = false;
    const settle = (phase: Phase, error: string | null = null) =>
      !cancelled && setState({ key, phase, error, fetching: false });

    // A refresh keeps the last figures on screen while the new ones are read.
    setState({ key, phase: kept ? 'ready' : 'loading', error: null, fetching: true });
    read(period)
      .then(next => {
        if (next) {
          snapshots.set(key, next);
        }
        settle(next ? 'ready' : 'not-installed');
      })
      .catch(err => {
        if (isForbidden(err)) {
          settle('forbidden');
        } else {
          settle(isNotAnswering(err) ? 'not-answering' : 'error', messageOf(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key, period, nonce]);

  // For the one render between picking a period and the effect above, the state
  // is still the last period's.
  const current = state.key === key;
  return {
    snapshot: snapshots.get(key) ?? null,
    phase: current ? state.phase : ('loading' as Phase),
    error: current ? state.error : null,
    fetching: current ? state.fetching : true,
    refresh: () => setNonce(n => n + 1),
  };
}

/** The workloads of one namespace, asked for when its panel is opened. */
export function useWorkloads(at: OpenCostAt, period: string, namespace: string, readAt: number) {
  const [state, setState] = React.useState<{ rows: Spender[] | null; error: string | null }>({
    rows: null,
    error: null,
  });
  const { namespace: ns, service, port } = at;

  React.useEffect(() => {
    let cancelled = false;
    setState({ rows: null, error: null });
    fetchWorkloads({ namespace: ns, service, port }, period, namespace)
      .then(rows => !cancelled && setState({ rows, error: null }))
      .catch(err => !cancelled && setState({ rows: null, error: messageOf(err) }));
    return () => {
      cancelled = true;
    };
  }, [ns, service, port, period, namespace, readAt]);

  return state;
}
