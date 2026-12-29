/** Whether the program behind each thing to order is there, looking again while one starts, and installing it. */
import React from 'react';
import {
  Checked,
  findPrograms,
  FoundPrograms,
  installProgram,
  Programmed,
  programProblem,
  SERVICE_NEEDS,
} from '../../k8s/servicePrograms';
import { without } from '../../services/shared';
import { explain } from '../selfCheckout/parts';

const EVERY = 5000;

export interface Programs {
  /** Null until it is known. */
  found: FoundPrograms | null;
  /** Those whose program was asked for here and does not run yet. */
  installing: string[];
  /** What went wrong, by what needs it. */
  problems: Record<string, string>;
  install: (service: Programmed) => Promise<void>;
}

/** `needs` has to be the same list each time. */
export function usePrograms(needs: Checked[] = SERVICE_NEEDS): Programs {
  const [found, setFound] = React.useState<FoundPrograms | null>(null);
  const [installing, setInstalling] = React.useState<string[]>([]);
  const [problems, setProblems] = React.useState<Record<string, string>>({});
  const waited = React.useRef<string[]>([]);
  waited.current = installing;
  const latest = React.useRef<FoundPrograms | null>(null);
  latest.current = found;

  const isWaiting =
    installing.length > 0 ||
    !found ||
    Object.values(found.programs).some(({ state }) => state === 'starting');

  React.useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!document.hidden) {
        const now = await findPrograms(needs);
        const asked = needs.filter(s => waited.current.includes(s.id));
        const left = asked.filter(s => now.programs[s.id].state !== 'running');
        const why = await Promise.all(left.map(programProblem));
        if (cancelled) {
          return;
        }
        if (asked.length && !left.length) {
          // Headlamp does not ask again for kinds that were not there.
          window.location.reload();
          return;
        }
        setFound(now);
        if (asked.length) {
          setProblems(
            Object.fromEntries(left.flatMap((s, i) => (why[i] ? [[s.id, why[i] as string]] : [])))
          );
        }
      }
      timer = setTimeout(look, EVERY);
    };
    if (isWaiting) {
      look();
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isWaiting, needs]);

  const install = React.useCallback(async (service: Programmed) => {
    const { id, program } = service;
    setProblems(all => without(all, id));
    setInstalling(ids => [...ids, id]);
    try {
      await installProgram(service, latest.current);
    } catch (err: any) {
      setInstalling(ids => ids.filter(other => other !== id));
      setProblems(all => ({
        ...all,
        [id]:
          err?.status === 409
            ? `Something else already manages ${program.name} here. Whoever set up this cluster can tell you what.`
            : explain(err),
      }));
    }
  }, []);

  return { found, installing, problems, install };
}
