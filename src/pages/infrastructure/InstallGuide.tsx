/** Installing what an order needs, with a button or by hand. Each step ticks itself off. */
import React from 'react';
import { mayInstall, OLDEST_KUBERNETES, PROGRAMS, ProgramState } from '../../k8s/cloudSetup';
import { ReadyState, readyTone } from '../../k8s/conditions';
import { EvoCloudPalette } from '../../palette';
import { Code, Loading, Pill } from '../../ui/chrome';
import { CommandBox } from '../compliance/shared';
import { MainButton, Note, StepNumber } from '../selfCheckout/parts';
import { TextButton } from './inputs';
import { Programs } from './useCloudSetup';

const STATE: Record<ProgramState, { label: string; tone: ReadyState }> = {
  missing: { label: 'Not installed', tone: 'unknown' },
  starting: { label: 'Starting', tone: 'reconciling' },
  running: { label: 'Installed', tone: 'ready' },
  unknown: { label: 'Could not check', tone: 'unknown' },
};

export function InstallGuide({
  C,
  programs,
  cluster,
}: {
  C: EvoCloudPalette;
  programs: Programs;
  cluster: string;
}) {
  const { installing, problem, installAll } = programs;
  const setup = programs.setup!;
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

  const left = PROGRAMS.filter(({ id }) => ['missing', 'starting'].includes(setup.states[id]));
  const missing = left.filter(({ id }) => setup.states[id] === 'missing');
  const isStarting = left.some(({ id }) => setup.states[id] === 'starting');
  const isTooOld = !!setup.tooOld && setup.states.flux === 'missing';
  const where = cluster ? <Code>{cluster}</Code> : 'this cluster';
  const them = left.length > 1 ? 'them' : 'it';

  return (
    <section
      aria-label="What to install first"
      style={{
        padding: '16px 18px',
        background: C.surface,
        border: `1px solid ${C.goldBorder}`,
        borderRadius: '12px',
        fontSize: '13px',
        lineHeight: 1.6,
        color: C.textMuted,
      }}
    >
      <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 600, color: C.text }}>
        {left.length > 1 ? 'First, install two programs' : `First, install ${left[0]?.name}`}
      </h3>
      <p style={{ margin: '2px 0 14px' }}>
        Nothing can be created without {them}. This is done once per cluster.
      </p>

      <div style={{ display: 'grid', gap: '10px', marginBottom: '16px' }}>
        {isTooOld && (
          <Note C={C} bad>
            This cluster has Kubernetes {setup.tooOld}, and Flux {PROGRAMS[0].version} needs 1.
            {OLDEST_KUBERNETES} or newer. Update Kubernetes first.
          </Note>
        )}
        {problem && (
          <Note C={C} bad>
            {problem}
          </Note>
        )}
        {action()}
      </div>

      <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '16px' }}>
        {PROGRAMS.map(({ id, name, does, command, docs }, i) => {
          const state = setup.states[id];
          const isNow = installing?.id === id && state !== 'running';
          return (
            <li key={id} style={{ display: 'flex', gap: '12px' }}>
              <StepNumber C={C}>{i + 1}</StepNumber>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontWeight: 600, color: C.text }}>{name}</span>
                  <span role="status" style={{ display: 'inline-flex' }}>
                    <Pill
                      {...readyTone(C, isNow ? 'reconciling' : STATE[state].tone)}
                      busy={isNow || state === 'starting'}
                    >
                      {isNow && state === 'missing' ? 'Installing' : STATE[state].label}
                    </Pill>
                  </span>
                </div>
                <div>
                  It {does}{' '}
                  <a
                    href={docs}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{ fontWeight: 600, color: C.link }}
                  >
                    Its own guide ↗
                  </a>
                </div>
                {state === 'missing' && !installing && (
                  <div style={{ marginTop: '6px' }}>
                    <div style={{ marginBottom: '4px' }}>
                      {i > 0 && setup.states.flux !== 'running'
                        ? 'By hand, once step 1 says Installed:'
                        : 'By hand, in a terminal:'}
                    </div>
                    <CommandBox C={C} command={command} label={name} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {isStarting && (
        <div style={{ marginTop: '14px' }}>
          Still starting after five minutes? This shows what is wrong:
          <div style={{ marginTop: '4px' }}>
            <CommandBox C={C} command="kubectl get pods -n flux-system" label="the programs" />
          </div>
        </div>
      )}
    </section>
  );

  function action() {
    if (installing) {
      const { id, done, of } = installing;
      const { name } = PROGRAMS.find(p => p.id === id)!;
      return (
        <Loading C={C}>
          <strong style={{ fontWeight: 600, color: C.text }}>
            {done === null
              ? `Waiting for ${name} to start.`
              : `Installing ${name}: ${done} of ${of} parts.`}
          </strong>{' '}
          This takes a few minutes. Keep this page open.
        </Loading>
      );
    }
    if (!missing.length || isTooOld) {
      return null;
    }
    if (isAdmin === false) {
      return (
        <Note C={C}>
          Only an admin of this cluster can install {them}. Send them this page or the commands
          below.
        </Note>
      );
    }
    if (isAsking) {
      return (
        <Note C={C}>
          This puts {missing.map(p => `${p.name} ${p.version}`).join(' and ')} on {where}.{' '}
          {missing.length > 1 ? 'They get' : 'It gets'} full control of this cluster, which{' '}
          {missing.length > 1 ? 'they need' : 'it needs'} to work.
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginTop: '10px' }}>
            <MainButton
              C={C}
              onClick={() => {
                setIsAsking(false);
                installAll();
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
          {missing.length > 1 ? 'Install both' : `Install ${missing[0].name}`}
        </MainButton>
      </div>
    );
  }
}
