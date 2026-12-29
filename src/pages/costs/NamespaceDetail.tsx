/**
 * One namespace's costs in full, for the side panel: what the money is for, and
 * which workloads it goes to.
 */
import { Router } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { money, OpenCostAt, Spender } from '../../k8s/opencost';
import { EvoCloudPalette } from '../../palette';
import { CLIP, Dot, Loading, NUMERIC } from '../../ui/chrome';
import { BarChart } from '../overview/Charts';
import { efficiencyText, partsOf } from './model';
import { useWorkloads } from './useCosts';

// Via the namespace, not `lib/lib/router` — see the note in ui/chrome.tsx.
const { createRouteURL } = Router;

/** Below this much of what it asked for, a workload is worth a second look. */
const WASTEFUL = 0.2;

function Heading({ C, children }: { C: EvoCloudPalette; children: React.ReactNode }) {
  return (
    <div
      style={{
        fontSize: '9.5px',
        fontWeight: 700,
        letterSpacing: '0.11em',
        textTransform: 'uppercase',
        color: C.textFaint,
        margin: '22px 0 8px',
      }}
    >
      {children}
    </div>
  );
}

export function NamespaceDetail({
  C,
  spender,
  at,
  period,
  readAt,
}: {
  C: EvoCloudPalette;
  spender: Spender;
  at: OpenCostAt;
  period: string;
  readAt: number;
}) {
  const { rows, error } = useWorkloads(at, period, spender.key, readAt);
  const real = !spender.key.startsWith('__');

  return (
    <div>
      <div style={{ ...NUMERIC, fontSize: '26px', fontWeight: 600, color: C.text }}>
        {money(spender.costs.total)}
      </div>
      <div style={{ marginTop: '4px', fontSize: '12.5px', color: C.textMuted, lineHeight: 1.5 }}>
        {spender.efficiency === null
          ? 'It asked for no CPU or memory.'
          : `It used ${efficiencyText(spender.efficiency)} of the CPU and memory it asked for.`}
      </div>

      <Heading C={C}>What it is for</Heading>
      <BarChart C={C} rows={partsOf(spender.costs)} unit="dollar" format={money} />

      <Heading C={C}>Workloads</Heading>
      {error ? (
        <div style={{ fontSize: '12.5px', color: C.textMuted }}>Could not be read: {error}</div>
      ) : !rows ? (
        <Loading C={C}>Asking OpenCost</Loading>
      ) : rows.length === 0 ? (
        <div style={{ fontSize: '12.5px', color: C.textMuted }}>None in this period.</div>
      ) : (
        <div style={{ border: `1px solid ${C.border}`, borderRadius: '8px', overflow: 'hidden' }}>
          {rows.map((row, i) => (
            <div
              key={row.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '8px 12px',
                borderTop: i ? `1px solid ${C.divider}` : 0,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ ...CLIP, fontSize: '13px', color: C.textValue }} title={row.name}>
                  {row.name}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    marginTop: '2px',
                    fontSize: '11.5px',
                    color: C.textDim,
                  }}
                >
                  {row.kind && <span>{row.kind}</span>}
                  {row.efficiency !== null && (
                    <>
                      {row.efficiency < WASTEFUL && (
                        <Dot color={C.gold} title="Uses little of what it asked for" />
                      )}
                      <span>{efficiencyText(row.efficiency)} in use</span>
                    </>
                  )}
                </div>
              </div>
              <span style={{ ...NUMERIC, fontSize: '13px', fontWeight: 600, color: C.textValue }}>
                {money(row.costs.total)}
              </span>
            </div>
          ))}
        </div>
      )}

      {real && (
        <div style={{ marginTop: '18px', fontSize: '12.5px' }}>
          <RouterLink
            to={createRouteURL('namespace', { name: spender.key })}
            style={{ color: C.link }}
          >
            Open the namespace in Headlamp
          </RouterLink>
        </div>
      )}
    </div>
  );
}
