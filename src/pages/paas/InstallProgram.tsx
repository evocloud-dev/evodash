/** Installing the program behind a service, with a button or by hand. */
import { Router } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { mayInstall } from '../../k8s/cloudSetup';
import { CERT_MANAGER, chartsFor, Programmed } from '../../k8s/servicePrograms';
import { EvoCloudPalette } from '../../palette';
import { SERVICES } from '../../services';
import { ServiceProgram } from '../../services/types';
import { Code, Loading } from '../../ui/chrome';
import { CommandBox } from '../compliance/shared';
import { TextButton } from '../infrastructure/inputs';
import { MainButton, Note } from '../selfCheckout/parts';
import { Programs } from './usePrograms';

// Via the namespace, not `lib/lib/router` — see the note in ui/chrome.tsx.
const { createRouteURL } = Router;

/** The same chart by hand, without Flux. */
const commandOf = (chart: ServiceProgram['chart']) =>
  `helm install ${chart.name} ` +
  (chart.url.startsWith('oci://')
    ? chart.url
    : `${chart.chart ?? chart.name} --repo ${chart.url}`) +
  ` --version "${chart.tag ?? chart.version}" ` +
  `--namespace ${chart.namespace} --create-namespace` +
  (Object.keys(chart.values).length ? ` --set-json '${JSON.stringify(chart.values)}'` : '') +
  (chart === CERT_MANAGER ? ' --wait' : '');

export function InstallProgram({
  C,
  service,
  programs,
  cluster,
  why,
  beware,
}: {
  C: EvoCloudPalette;
  service: Programmed;
  programs: Programs;
  cluster: string;
  /** What it is for, where the usual sentence does not fit. */
  why?: string;
  /** What to know before installing it. */
  beware?: string;
}) {
  const { program, name } = service;
  const [isAsking, setIsAsking] = React.useState(false);
  const [isAdmin, setIsAdmin] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    mayInstall()
      .catch(() => false)
      .then(yes => !cancelled && setIsAdmin(yes));
    return () => {
      cancelled = true;
    };
  }, []);
  const state = programs.found?.programs[service.id].state;
  const isBusy = programs.installing.includes(service.id) || state === 'starting';
  const problem = programs.problems[service.id];
  const charts = chartsFor(service, programs.found);
  const bringsCertManager = program.chart !== CERT_MANAGER && charts.includes(CERT_MANAGER);
  const { brings } = program;
  const brought = brings && SERVICES.find(s => s.id === brings.service);
  const bringsAnother = !!brought && !programs.found?.programs[brought.id].namespace;
  /** Installed by this too, so the two must not run at once. */
  const isBeingBrought = !!brought && programs.installing.includes(brought.id);

  return (
    <div style={{ display: 'grid', gap: '16px', fontSize: '13px', lineHeight: 1.6 }}>
      <p style={{ margin: 0, color: C.textMuted }}>
        {why ?? (
          <>
            {name} needs <strong style={{ fontWeight: 600, color: C.text }}>{program.name}</strong>{' '}
            on this cluster. It creates each {name} that is ordered and looks after it.
          </>
        )}{' '}
        This is done once per cluster.{' '}
        <a
          href={program.docs}
          target="_blank"
          rel="noreferrer noopener"
          style={{ fontWeight: 600, color: C.link }}
        >
          Its own guide ↗
        </a>
      </p>
      {problem && (
        <Note C={C} bad>
          {problem}
        </Note>
      )}
      {action()}
      {!isBusy && (
        <details style={{ color: C.textMuted }}>
          <summary style={{ cursor: 'pointer' }}>Install it by hand instead</summary>
          <div style={{ display: 'grid', gap: '8px', marginTop: '8px' }}>
            {charts.map(chart => (
              <CommandBox key={chart.name} C={C} command={commandOf(chart)} label={chart.name} />
            ))}
          </div>
        </details>
      )}
    </div>
  );

  function action() {
    if (isBusy) {
      return (
        <Loading C={C}>
          <strong style={{ fontWeight: 600, color: C.text }}>
            {state === 'starting'
              ? `Waiting for ${program.name} to start.`
              : `Installing ${program.name}.`}
          </strong>{' '}
          This takes a few minutes. The page updates by itself.
        </Loading>
      );
    }
    if (programs.found?.flux !== 'running' && programs.found?.flux !== 'unknown') {
      return (
        <Note C={C}>
          The button for this needs Flux, which is not running here. Install it on{' '}
          <RouterLink
            to={createRouteURL('evocloud-self-checkout-infrastructure')}
            style={{ fontWeight: 600, color: C.link }}
          >
            Infrastructure
          </RouterLink>{' '}
          first, or install {program.name} by hand.
        </Note>
      );
    }
    if (isAdmin === false) {
      return (
        <Note C={C}>
          Only an admin of this cluster can install it. Send them this page or the command below.
        </Note>
      );
    }
    if (isBeingBrought) {
      return (
        <Note C={C}>
          It also needs {brought?.program.name}, which is being installed for {brought?.name} right
          now. Install this once that is done.
        </Note>
      );
    }
    if (isAsking) {
      return (
        <Note C={C}>
          This puts {program.name} on {cluster ? <Code>{cluster}</Code> : 'this cluster'}, in the
          namespace <Code>{program.chart.namespace}</Code>. It may then create and change things in
          every namespace, which it needs to work.{beware && ` ${beware}`}
          {bringsCertManager && (
            <>
              {' '}
              It also installs cert-manager, which makes the certificates it needs and is not here
              yet.
            </>
          )}
          {bringsAnother && (
            <>
              {' '}
              {brought?.program.name} comes with it, so you can order {brought?.name} as well.
            </>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginTop: '10px' }}>
            <MainButton
              C={C}
              onClick={() => {
                setIsAsking(false);
                programs.install(service);
              }}
            >
              Yes, install
            </MainButton>
            <TextButton C={C} onClick={() => setIsAsking(false)}>
              Cancel
            </TextButton>
          </div>
        </Note>
      );
    }
    return (
      <div>
        <MainButton C={C} disabled={isAdmin === null} onClick={() => setIsAsking(true)}>
          Install {program.name}
        </MainButton>
      </div>
    );
  }
}
