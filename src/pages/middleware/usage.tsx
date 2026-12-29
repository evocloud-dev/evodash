/** What to do with each thing once it is there, for the panel of an order. */
import { Router } from '@kinvolk/headlamp-plugin/lib';
import yaml from 'js-yaml';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Issuer } from '../../middleware/certificates';
import { useIn } from '../../middleware/daprConnectors';
import { dashboardPath, findGrafana, GrafanaAt, LOCAL } from '../../middleware/grafanaDashboards';
import { Around, MiddlewareOrder } from '../../middleware/types';
import { EvoCloudPalette } from '../../palette';
import { Code, KeyValue, Loading } from '../../ui/chrome';
import { CommandBox } from '../compliance/shared';
import { CodeBox } from '../selfCheckout/parts';

// Via the namespace, not `lib/lib/router` — see the note in ui/chrome.tsx.
const { createRouteURL } = Router;

export interface UsageProps {
  C: EvoCloudPalette;
  order: MiddlewareOrder;
  around: Around;
  issuers: Issuer[] | null | undefined;
}

export const paragraph = (C: EvoCloudPalette): React.CSSProperties => ({
  margin: 0,
  fontSize: '12.5px',
  lineHeight: 1.5,
  color: C.textMuted,
});

const link = (C: EvoCloudPalette): React.CSSProperties => ({ fontWeight: 600, color: C.link });

export const Usage = (props: UsageProps) => (
  <div style={{ display: 'grid', gap: '10px' }}>
    {
      {
        certificates: <UseCertificate {...props} />,
        'dns-records': <UseName {...props} />,
        'dapr-connectors': <UseConnector {...props} />,
        'grafana-dashboard': <UseDashboard {...props} />,
      }[props.order.kind.id]
    }
  </div>
);

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** What there is to say about it, by its card. */
export function aboutIt({ kind, object, detail }: MiddlewareOrder): KeyValue[] {
  switch (kind.id) {
    case 'certificates': {
      const { dnsNames = [], issuerRef } = object.spec;
      const { notAfter, renewalTime } = object.status ?? {};
      return [
        { k: dnsNames.length > 1 ? 'Addresses' : 'Address', v: dnsNames.join(', ') },
        { k: 'Signed by', v: issuerRef.name },
        ...(notAfter ? [{ k: 'Valid until', v: day(notAfter) }] : []),
        ...(renewalTime ? [{ k: 'Renews on', v: `${day(renewalTime)}, by itself` }] : []),
      ];
    }
    case 'dns-records':
      return [
        { k: 'Address', v: detail },
        { k: 'Leads to', v: object.spec.endpoints?.[0]?.targets?.join(', ') },
      ];
    case 'dapr-connectors':
      return [
        { k: 'Links to', v: detail },
        { k: 'Used to', v: object.spec.type.startsWith('state.') ? 'Keep data' : 'Send messages' },
        { k: 'Only for', v: object.scopes?.join(', ') ?? 'Every app in the namespace' },
      ];
    default:
      return [{ k: 'Shows', v: detail }];
  }
}

/* ------------------------------------------------------------ certificates */

/** The part of a Gateway that uses it, one per address. */
const listenersOf = (addresses: string[], secret: string) =>
  yaml.dump({
    listeners: addresses.map((hostname, i) => ({
      name: addresses.length > 1 ? `https-${i + 1}` : 'https',
      hostname,
      port: 443,
      protocol: 'HTTPS',
      tls: { mode: 'Terminate', certificateRefs: [{ name: secret }] },
    })),
  });

function UseCertificate({ C, order, issuers }: UsageProps) {
  const { dnsNames = [], secretName, issuerRef } = order.object.spec;
  const text = paragraph(C);
  return (
    <>
      <p style={text}>
        It is in the Secret{' '}
        {order.state.state === 'ready' ? (
          <RouterLink
            to={createRouteURL('secret', { namespace: order.namespace, name: secretName })}
            style={link(C)}
          >
            {secretName}
          </RouterLink>
        ) : (
          <Code>{secretName}</Code>
        )}
        . Name that Secret in what brings visitors to your app, in the namespace {order.namespace}.
        If that is a Gateway, add this under its <Code>spec</Code>:
      </p>
      <CodeBox
        C={C}
        code={listenersOf(dnsNames, secretName)}
        label={order.name}
        what="Gateway settings"
      />
      <p style={text}>
        If it is an Ingress, add this under its <Code>spec</Code>:
      </p>
      <CodeBox
        C={C}
        code={yaml.dump({ tls: [{ hosts: dnsNames, secretName }] })}
        label={order.name}
        what="Ingress settings"
      />
      {issuers?.find(i => i.name === issuerRef.name)?.trust === 'cluster' && (
        <p style={text}>
          Browsers show a warning until a computer trusts this cluster. For that, an admin takes the
          entry <Code>ca.crt</Code> from the Secret and adds it to the computer as a trusted root
          certificate. Never hand out <Code>tls.key</Code>.
        </p>
      )}
    </>
  );
}

/* ------------------------------------------------------------------- names */

function UseName({ C, order }: UsageProps) {
  const { dnsName = '', targets = [] } = order.object.spec.endpoints?.[0] ?? {};
  // A name with a * has no answer of its own.
  const asked = dnsName.replace(/^\*/, 'anything');
  return (
    <>
      <p style={paragraph(C)}>
        Whoever opens <Code>{dnsName}</Code> is led to <Code>{targets[0]}</Code>. Give it a few
        minutes, then check it with this. It should answer with that address:
      </p>
      <CommandBox C={C} command={`nslookup ${asked}`} label={`check for ${order.name}`} />
      <p style={paragraph(C)}>
        What is there has to know the name too: put it in the <Code>hostnames</Code> of your app’s
        HTTPRoute, or in the rules of its Ingress. For https, order a certificate for the same
        address.
      </p>
    </>
  );
}

/* -------------------------------------------------------------- connectors */

const onPods = yaml.dump({
  metadata: {
    annotations: {
      'dapr.io/enabled': 'true',
      'dapr.io/app-id': 'my-app',
      'dapr.io/app-port': '8080',
    },
  },
});

function UseConnector({ C, order }: UsageProps) {
  const { scopes, metadata } = order.object;
  const isState = useIn(order.object) === 'state';
  const text = paragraph(C);
  return (
    <>
      <p style={text}>
        Switch Dapr on for your app. Put this in its Deployment, under <Code>template</Code>, with
        the id {scopes?.length ? `${scopes.join(' or ')}, the one you named,` : 'you like'} and the
        port your app listens on:
      </p>
      <CodeBox C={C} code={onPods} label={order.name} what="Dapr settings" />
      <p style={text}>
        {isState
          ? 'Your app then saves something by sending this to Dapr, which runs beside it:'
          : 'Your app then sends a message like this to Dapr, which runs beside it. The last part, orders, is the subject:'}
      </p>
      <CodeBox
        C={C}
        code={
          isState
            ? `POST http://localhost:3500/v1.0/state/${metadata.name}\n[{ "key": "cart-7", "value": "3 apples" }]`
            : `POST http://localhost:3500/v1.0/publish/${metadata.name}/orders\n{ "order": 7 }`
        }
        label={order.name}
        what="example"
      />
      <p style={text}>
        <a
          href={
            isState
              ? 'https://docs.dapr.io/developing-applications/building-blocks/state-management/'
              : 'https://docs.dapr.io/developing-applications/building-blocks/pubsub/'
          }
          target="_blank"
          rel="noreferrer noopener"
          style={link(C)}
        >
          {isState ? 'How to read it back ↗' : 'How to receive messages ↗'}
        </a>
      </p>
    </>
  );
}

/* -------------------------------------------------------------- dashboards */

function UseDashboard({ C, order, around: { programs } }: UsageProps) {
  const [grafana, setGrafana] = React.useState<GrafanaAt | null>(null);
  React.useEffect(() => {
    if (!programs) {
      return undefined;
    }
    let cancelled = false;
    findGrafana(programs).then(found => !cancelled && setGrafana(found));
    return () => {
      cancelled = true;
    };
  }, [programs]);
  const path = dashboardPath(order.namespace, order.name);
  const text = paragraph(C);
  const open = (url: string, label: string) => (
    <a href={url} target="_blank" rel="noreferrer noopener" style={link(C)}>
      {label} ↗
    </a>
  );
  if (!grafana) {
    return <Loading C={C}>Looking for Grafana</Loading>;
  }
  if (grafana.url) {
    return (
      <p style={text}>
        {open(`${grafana.url}${path}`, 'Open it in Grafana')}
        <br />
        Grafana asks you to sign in. A new one is there after about a minute.
      </p>
    );
  }
  return grafana.command ? (
    <>
      <p style={text}>Grafana has no address on this cluster. Run this, and leave it running:</p>
      <CommandBox C={C} command={grafana.command} label={`way to ${order.name}`} />
      <p style={text}>
        Then {open(`http://localhost:${LOCAL}${path}`, 'open it in Grafana')}. A new one is there
        after about a minute.
      </p>
    </>
  ) : (
    <p style={text}>
      In Grafana, look for <Code>{`${order.name} (${order.namespace})`}</Code> under Dashboards. A
      new one is there after about a minute.
    </p>
  );
}
