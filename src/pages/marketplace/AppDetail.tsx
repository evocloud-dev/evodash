/**
 * One app in full, for the side panel: what it is, whether it is here, how to
 * install it and what that puts on the cluster.
 *
 * It hands over the commands rather than running them. The apps are Timoni
 * modules, which take Timoni to turn into something a cluster understands, and
 * that does not run in a browser.
 */
import { Router } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { appPage, installCommands } from '../../k8s/appCatalog';
import { EvoCloudPalette } from '../../palette';
import { Chip, Code, Dot, MONO } from '../../ui/chrome';
import { InstallSteps } from '../compliance/shared';
import { AppView } from './model';

// Via the namespace, not `lib/lib/router` — see the note in ui/chrome.tsx.
const { createRouteURL } = Router;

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

export function AppDetail({ C, view }: { C: EvoCloudPalette; view: AppView }) {
  const { app, installed } = view;
  const prose: React.CSSProperties = { fontSize: '13px', lineHeight: 1.55, color: C.textMuted };
  const links = [
    { href: app.website, label: 'Website' },
    { href: app.source === app.website ? null : app.source, label: 'Source code' },
    { href: appPage(app), label: 'Settings and guide' },
  ];

  return (
    <div>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {app.categories.map(category => (
          <Chip C={C} key={category}>
            {category}
          </Chip>
        ))}
      </div>
      <p style={{ ...prose, margin: '12px 0' }}>{app.description}</p>
      <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '12.5px' }}>
        {links.map(
          ({ href, label }) =>
            href && (
              <a
                key={label}
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                style={{ color: C.link }}
              >
                {label} ↗
              </a>
            )
        )}
      </div>

      {!!installed?.length && (
        <>
          <Heading C={C}>On this cluster</Heading>
          <div style={{ border: `1px solid ${C.border}`, borderRadius: '8px', overflow: 'hidden' }}>
            {installed.map(({ workload, version }, i) => (
              <div
                key={`${workload.kind}/${workload.namespace}/${workload.name}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '8px 12px',
                  borderTop: i ? `1px solid ${C.divider}` : 0,
                  fontSize: '12.5px',
                }}
              >
                <Dot color={C.healthy} />
                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <RouterLink
                    to={createRouteURL(workload.kind, {
                      namespace: workload.namespace,
                      name: workload.name,
                    })}
                    style={{ color: C.link }}
                  >
                    {workload.name}
                  </RouterLink>{' '}
                  <span style={{ color: C.textDim }}>in {workload.namespace}</span>
                </span>
                <span style={{ fontFamily: MONO, fontSize: '11.5px', color: C.textMuted }}>
                  {version ?? 'no version'}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <Heading C={C}>{installed?.length ? 'Install another' : 'Install it'}</Heading>
      <div style={prose}>
        Run these where you use <Code>kubectl</Code> and have <Code>timoni</Code>. The app gets a
        namespace of its own, <Code>{app.id}</Code>.
      </div>
      <InstallSteps C={C} steps={installCommands(app)} />
      {app.knownPasswords && (
        <div
          role="note"
          style={{
            padding: '9px 12px',
            border: `1px solid ${C.goldBorder}`,
            borderRadius: '8px',
            background: C.goldSoft,
            fontSize: '12.5px',
            lineHeight: 1.5,
            color: C.textMuted,
          }}
        >
          Its default settings contain passwords that are public on GitHub. Fine for a try; for real
          use, set your own first, as its{' '}
          <a
            href={appPage(app)}
            target="_blank"
            rel="noreferrer noopener"
            style={{ color: C.link }}
          >
            guide
          </a>{' '}
          shows.
        </div>
      )}

      {app.needs.length > 0 && (
        <>
          <Heading C={C}>What it needs</Heading>
          <ul style={{ ...prose, margin: 0, paddingLeft: '18px' }}>
            {app.needs.map(need => (
              <li key={need}>{need}</li>
            ))}
          </ul>
        </>
      )}

      {app.parts.length > 0 && (
        <>
          <Heading C={C}>What gets installed</Heading>
          {app.parts.map((part, i) => (
            <div key={i} style={{ marginBottom: '10px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, color: C.textValue }}>
                {part.name}
              </div>
              <div style={{ ...prose, fontSize: '12.5px', overflowWrap: 'anywhere' }}>
                {part.what}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
