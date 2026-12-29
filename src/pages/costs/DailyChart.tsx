/**
 * What each day cost, and how much of it nothing used.
 *
 * Stacked, because the two add up to what the day cost. Colours are slots 1 and
 * 2 of the Overview charts' palette, and hand-drawn for the same reason those are.
 */
import React from 'react';
import { Day, money } from '../../k8s/opencost';
import { EvoCloudPalette } from '../../palette';
import { NUMERIC } from '../../ui/chrome';
import { Tooltip, useSeries, useTooltip } from '../overview/Charts';
import { axisSteps } from './model';

const HEIGHT = 168;
/** Dates under the columns, however many columns there are. */
const MOST_DATES = 7;

// OpenCost's days run from midnight to midnight UTC, so they are named in UTC:
// in the reader's own time zone a column could carry the day before.
const short = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Whole dollars on the axis once the steps are whole. */
const tick = (value: number) =>
  Number.isInteger(value) ? `$${value.toLocaleString('en-US')}` : money(value);

export function DailyChart({ C, days }: { C: EvoCloudPalette; days: Day[] }) {
  const [usedColor, unusedColor] = useSeries();
  const { tip, bind } = useTooltip();
  const steps = axisSteps(Math.max(...days.map(d => d.used + d.unused), 0));
  const top = steps[steps.length - 1] || 1;
  const every = Math.ceil(days.length / MOST_DATES);

  const legend = (color: string, label: string) => (
    <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
      <span style={{ width: '9px', height: '9px', borderRadius: '2px', background: color }} />
      <span style={{ fontSize: '11.5px', color: C.textMuted }}>{label}</span>
    </span>
  );

  return (
    <div>
      <div style={{ display: 'flex', gap: '16px', marginBottom: '14px' }}>
        {legend(usedColor, 'Used by namespaces')}
        {legend(unusedColor, 'Not used')}
      </div>

      <div style={{ display: 'flex', gap: '10px' }}>
        <div style={{ position: 'relative', width: '44px', height: `${HEIGHT}px`, flex: 'none' }}>
          {steps.map(step => (
            <span
              key={step}
              style={{
                ...NUMERIC,
                position: 'absolute',
                right: 0,
                bottom: `${(step / top) * 100}%`,
                transform: 'translateY(50%)',
                fontSize: '10.5px',
                color: C.textDim,
              }}
            >
              {tick(step)}
            </span>
          ))}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ position: 'relative', height: `${HEIGHT}px` }}>
            {steps.map(step => (
              <span
                key={step}
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: `${(step / top) * 100}%`,
                  height: '1px',
                  background: step === 0 ? C.border : C.divider,
                }}
              />
            ))}
            <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
              {days.map(day => {
                const text =
                  `${short(day.date)}${day.partial ? ' so far' : ''}: ` +
                  `${money(day.used)} used, ${money(day.unused)} not used`;
                return (
                  // The whole slot answers to the pointer, not only the column in it.
                  <div
                    key={day.date}
                    role="img"
                    aria-label={text}
                    {...bind(text)}
                    style={{
                      flex: '1 1 0',
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: '2px',
                    }}
                  >
                    {day.unused > 0 && (
                      <span
                        style={{
                          width: '70%',
                          maxWidth: '24px',
                          height: `${(day.unused / top) * 100}%`,
                          background: unusedColor,
                          borderRadius: '4px 4px 0 0',
                          opacity: day.partial ? 0.55 : 1,
                        }}
                      />
                    )}
                    {day.used > 0 && (
                      <span
                        style={{
                          width: '70%',
                          maxWidth: '24px',
                          height: `${(day.used / top) * 100}%`,
                          background: usedColor,
                          borderRadius: day.unused > 0 ? 0 : '4px 4px 0 0',
                          opacity: day.partial ? 0.55 : 1,
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', marginTop: '6px' }}>
            {days.map((day, i) => (
              <span
                key={day.date}
                style={{
                  flex: '1 1 0',
                  minWidth: 0,
                  display: 'flex',
                  justifyContent: 'center',
                  fontSize: '10.5px',
                  color: C.textDim,
                  whiteSpace: 'nowrap',
                }}
              >
                {/* Counted back from the last day, which always gets its date. */}
                {(days.length - 1 - i) % every === 0 ? short(day.date) : ''}
              </span>
            ))}
          </div>
        </div>
      </div>
      {days.some(d => d.partial) && (
        <div style={{ marginTop: '8px', fontSize: '11.5px', color: C.textDim }}>
          The paler column is today, which is not over yet. Days are in UTC.
        </div>
      )}
      {tip && <Tooltip C={C} tip={tip} />}
    </div>
  );
}
