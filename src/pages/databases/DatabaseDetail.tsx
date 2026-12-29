/**
 * One database in full, for the side panel.
 *
 * How to reach it comes first: that is what most people open it for, and what
 * no other page in Headlamp says in one place.
 */
import { Router } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { readyTone } from '../../k8s/conditions';
import { Address, Database } from '../../k8s/databases';
import { EvoCloudPalette } from '../../palette';
import { age, Chip, CopyButton, Dot, KeyValue, KeyValues, MONO, Pill } from '../../ui/chrome';
import { copiesText, copiesTitle } from './model';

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
        margin: '20px 0 8px',
      }}
    >
      {children}
    </div>
  );
}

function AddressRow({ C, at, name }: { C: EvoCloudPalette; at: Address; name: string }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 8px 8px 12px',
        background: C.surfaceSunken,
        border: `1px solid ${C.border}`,
        borderRadius: '8px',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '11.5px', color: C.textMuted }}>
          {at.use}
          {at.outside && ' · from outside the cluster'}
        </div>
        <div
          style={{
            marginTop: '2px',
            fontFamily: MONO,
            fontSize: '12.5px',
            color: C.textValue,
            overflowWrap: 'anywhere',
          }}
        >
          {at.address}
        </div>
      </div>
      <CopyButton C={C} value={at.address} label={`${name}, ${at.use}`} what="address" />
    </div>
  );
}

export function DatabaseDetail({ C, db }: { C: EvoCloudPalette; db: Database }) {
  const tone = readyTone(C, db.health.state);
  const link = (href: string, text: string) => (
    <RouterLink to={href} style={{ color: C.link }}>
      {text}
    </RouterLink>
  );

  const facts: KeyValue[] = [
    { k: 'engine', v: db.shape ? `${db.engine} (${db.shape})` : db.engine },
    { k: 'version', v: db.version ?? 'not reported' },
    { k: 'copies', v: <span title={copiesTitle(db)}>{copiesText(db)} ready</span> },
    {
      k: 'storage',
      v: !db.storage
        ? 'not reported'
        : db.storage.bytes
        ? `${db.storage.label} in total (${db.storage.detail})`
        : db.storage.detail,
    },
    { k: 'created', v: `${age(db.created)} ago` },
    {
      k: 'full record',
      v: link(
        createRouteURL('customresource', { crd: db.crd, namespace: db.ns, crName: db.name }),
        `${db.kind || 'Resource'} in Headlamp`
      ),
    },
  ];
  if (db.ready === null || db.copies === null) {
    facts[2] = { k: 'copies', v: copiesTitle(db) };
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <Chip C={C}>{db.ns}</Chip>
        <Pill fg={tone.fg} bg={tone.bg} border={tone.border} title={db.health.message}>
          <Dot color={tone.fg} />
          {db.health.label}
        </Pill>
      </div>

      {db.health.message && db.health.state !== 'ready' && (
        <div
          style={{
            marginTop: '12px',
            padding: '9px 11px',
            background: C.surfaceSunken,
            border: `1px solid ${db.health.state === 'failed' ? tone.border : C.border}`,
            borderRadius: '8px',
            fontSize: '12px',
            color: db.health.state === 'failed' ? C.danger : C.textMuted,
            overflowWrap: 'anywhere',
          }}
        >
          {db.health.message}
        </div>
      )}

      <Heading C={C}>Connect</Heading>
      {db.addresses.length === 0 ? (
        <span style={{ fontSize: '12px', color: C.textDimmer }}>
          No address yet. The operator has not made one for this database.
        </span>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {db.addresses.map(at => (
            <AddressRow key={`${at.use} ${at.address}`} C={C} at={at} name={db.name} />
          ))}
          {db.addresses.some(a => !a.outside) && (
            <span style={{ fontSize: '11.5px', color: C.textDimmer }}>
              Addresses ending in .svc work for apps running in this cluster.
            </span>
          )}
        </div>
      )}
      {db.secret && (
        <div style={{ marginTop: '10px', fontSize: '12px', color: C.textMuted }}>
          The login is in the Secret{' '}
          {link(createRouteURL('secret', { namespace: db.ns, name: db.secret }), db.secret)}.
        </div>
      )}

      <Heading C={C}>Details</Heading>
      <KeyValues C={C} rows={facts} />

      {db.conditions.length > 0 && (
        <>
          <Heading C={C}>What the operator says</Heading>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
            {db.conditions.map(condition => (
              <div key={condition.type} style={{ fontSize: '12px', overflowWrap: 'anywhere' }}>
                <span style={{ fontFamily: MONO, color: C.textValue }}>
                  {condition.type}: {condition.status}
                </span>
                {(condition.message || condition.reason) && (
                  <span style={{ marginLeft: '8px', color: C.textMuted }}>
                    {condition.message || condition.reason}
                  </span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
