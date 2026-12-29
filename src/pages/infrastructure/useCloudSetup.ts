/** Whether Flux and tofu-controller are there, looking again while one is not, and installing them. */
import React from 'react';
import {
  CloudSetup,
  cloudSetup,
  install,
  installProblem,
  isIncomplete,
  Program,
  PROGRAMS,
} from '../../k8s/cloudSetup';

const EVERY = 5000;
/** How long a program may take to start before it is worth saying so. */
const PATIENCE = 5 * 60_000;

/** Being installed now. `done` counts what was put on the cluster; null once it only has to start. */
export interface Installing {
  id: Program['id'];
  done: number | null;
  of: number;
}

export interface Programs {
  /** Null until it is known. */
  setup: CloudSetup | null;
  installing: Installing | null;
  problem: string | null;
  installAll: () => Promise<void>;
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function explainInstall(err: any, name: string): string {
  switch (err?.status) {
    case 403:
      return `${name} was not installed: you are not allowed to. Ask an admin of this cluster.`;
    case 409:
      return `${name} was not installed: something else already manages part of it here. Whoever set up this cluster can tell you what.`;
    default:
      return `${name} was not installed: ${err?.message || String(err)}`;
  }
}

export function useCloudSetup(): Programs {
  const [setup, setSetup] = React.useState<CloudSetup | null>(null);
  const [installing, setInstalling] = React.useState<Installing | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const isGone = React.useRef(false);
  const wasKindless = React.useRef(false);

  const look = React.useCallback(async () => {
    const found = await cloudSetup();
    if (!isGone.current) {
      wasKindless.current = wasKindless.current || found.kindless.length > 0;
      setSetup(found);
      if (wasKindless.current && !isIncomplete(found)) {
        // Headlamp does not ask again for kinds that were not there.
        window.location.reload();
      }
    }
    return found;
  }, []);

  React.useEffect(() => {
    isGone.current = false;
    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    const again = async () => {
      const found = document.hidden ? null : await look();
      if (!cancelled && (!found || isIncomplete(found))) {
        timer = setTimeout(again, EVERY);
      }
    };
    again();
    return () => {
      cancelled = true;
      isGone.current = true;
      clearTimeout(timer);
    };
  }, [look]);

  const installAll = React.useCallback(async () => {
    setProblem(null);
    for (const { id, name } of PROGRAMS) {
      let { states } = await look();
      try {
        if (states[id] === 'missing') {
          await install(id, (done, of) => setInstalling({ id, done, of }));
        }
      } catch (err) {
        setProblem(explainInstall(err, name));
        break;
      }
      setInstalling({ id, done: null, of: 0 });
      const until = Date.now() + PATIENCE;
      while (['missing', 'starting'].includes(states[id]) && Date.now() < until) {
        await wait(EVERY);
        if (isGone.current) {
          return;
        }
        ({ states } = await look());
      }
      if (['missing', 'starting'].includes(states[id])) {
        const why = id === 'tofu' ? await installProblem() : null;
        setProblem(
          why
            ? `${name} could not start: ${why}`
            : `${name} is on the cluster but has not started after five minutes.`
        );
        break;
      }
    }
    setInstalling(null);
  }, [look]);

  return { setup, installing, problem, installAll };
}
