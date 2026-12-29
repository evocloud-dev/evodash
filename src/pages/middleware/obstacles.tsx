/**
 * What has to be done before something can be ordered, besides installing its
 * program: what the card says, and what is behind it.
 */
import { Router } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { OWN } from '../../middleware/certificates';
import { canLink } from '../../middleware/daprConnectors';
import { dnsSetup } from '../../middleware/dnsRecords';
import { loaderOf } from '../../middleware/grafanaDashboards';
import { Middleware } from '../../middleware/types';
import { EvoCloudPalette } from '../../palette';
import { Code } from '../../ui/chrome';
import { Obstacle } from '../selfCheckout/OrdersPage';
import { Note } from '../selfCheckout/parts';
import { IssuerSetup } from './IssuerSetup';
import { MiddlewareHere } from './useMiddleware';

const { createRouteURL } = Router;

/** Undefined while it is not known yet. */
export function obstacleTo(
  { id, needs }: Middleware,
  here: MiddlewareHere,
  C: EvoCloudPalette
): Obstacle | null | undefined {
  const { found } = here.programs;
  if (!found) {
    return undefined;
  }
  const { state, namespace, deployment } = found.programs[id];
  switch (id) {
    case 'dns-records': {
      const { obstacle } = dnsSetup(found);
      return obstacle
        ? {
            action: 'Set up first',
            title: 'Set up DNS Records',
            content: <DnsSetup C={C} runs={obstacle === 'not-looking'} docs={needs.program.docs} />,
          }
        : null;
    }
    case 'certificates': {
      const { issuers } = here;
      if (state === 'missing' || issuers === null) {
        return null;
      }
      // None can sign yet, but for one that was just made here.
      return issuers?.every(i => i.name === OWN && !i.isReady)
        ? {
            action: 'Set up first',
            title: 'Set up Certificates',
            content: (
              <IssuerSetup
                C={C}
                namespace={namespace ?? needs.program.chart.namespace}
                made={issuers[0]}
                onStarted={here.lookForIssuers}
              />
            ),
          }
        : issuers && null;
    }
    case 'dapr-connectors': {
      const { services } = here.around;
      if (state === 'missing') {
        return null;
      }
      return services?.some(canLink)
        ? null
        : (services && {
            action: 'Order a database first',
            title: 'Nothing to link to yet',
            content: (
              <p style={text(C)}>
                A connector links your app to something ordered on{' '}
                <RouterLink
                  to={createRouteURL('evocloud-self-checkout-paas-services')}
                  style={{ fontWeight: 600, color: C.link }}
                >
                  PaaS Services
                </RouterLink>
                . Order a PostgreSQL, Redis, Dragonfly, RabbitMQ or Kafka there first, then come
                back.
              </p>
            ),
          }) ||
            undefined;
    }
    default:
      return deployment && !loaderOf(found)
        ? {
            action: 'Set up first',
            title: 'Set up Grafana dashboards',
            content: (
              <div style={{ display: 'grid', gap: '14px' }}>
                <p style={text(C)}>
                  Grafana runs on this cluster, but nothing loads dashboards into it. An admin has
                  to switch that on in the settings Grafana was installed with:
                </p>
                <Note C={C}>
                  <Code>sidecar.dashboards.enabled: true</Code>,{' '}
                  <Code>sidecar.dashboards.labelValue: &quot;1&quot;</Code> and{' '}
                  <Code>sidecar.dashboards.searchNamespace: ALL</Code>
                </Note>
              </div>
            ),
          }
        : null;
  }
}

const text = (C: EvoCloudPalette): React.CSSProperties => ({
  margin: 0,
  fontSize: '13px',
  lineHeight: 1.6,
  color: C.textMuted,
});

/** No button, because nobody but an admin knows the DNS server and has a key for it. */
function DnsSetup({ C, runs, docs }: { C: EvoCloudPalette; runs: boolean; docs: string }) {
  const guide = (
    <a
      href={runs ? `${docs}latest/docs/sources/crd/` : docs}
      target="_blank"
      rel="noreferrer noopener"
      style={{ fontWeight: 600, color: C.link }}
    >
      Its own guide ↗
    </a>
  );
  if (runs) {
    return (
      <div style={{ display: 'grid', gap: '14px' }}>
        <p style={text(C)}>
          external-dns runs on this cluster, but it does not look at what is ordered here. An admin
          has to add <Code>crd</Code> to its <Code>sources</Code>. {guide}
        </p>
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <p style={text(C)}>
        Names are kept by a DNS server, which is usually outside this cluster. A program called{' '}
        <strong style={{ fontWeight: 600, color: C.text }}>external-dns</strong> tells it about each
        name ordered here, and that is not on this cluster yet.
      </p>
      <Note C={C}>
        There is no button for this one. It has to know which DNS server you use and needs a key to
        change it, so an admin sets it up.
      </Note>
      <p style={text(C)}>
        A full EvoCloud setup does this by itself, with its own DNS server. On any other cluster, an
        admin installs external-dns with <Code>crd</Code> among its <Code>sources</Code>. {guide}
      </p>
    </div>
  );
}
