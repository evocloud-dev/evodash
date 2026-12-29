/** Questions and pieces more than one service uses. */
import { Choice, ChoiceField, Form, NumberField } from '../clouds/types';
import { bytesOf } from '../k8s/databases';
import { KubeObject } from './types';

/** How strong each copy is. */
export interface Size extends Choice {
  /** In GB. */
  memory: number;
  /** What is set aside for it, and the most it may take. */
  cpu: string;
  cpuLimit: string;
}

/** A size nobody picked here: changed somewhere else. Left as it is. */
export const CUSTOM = 'custom';

export const size = (value: string, memory: number, cpu: string, cpuLimit: string, use: string) =>
  ({
    value,
    label: value[0].toUpperCase() + value.slice(1),
    detail: `${memory === 0.5 ? 'Half a GB' : `${memory} GB`} of memory. ${use}`,
    memory,
    cpu,
    cpuLimit,
  } as Size);

export const sizeField = (sizes: Size[]): ChoiceField => ({
  type: 'choice',
  key: 'size',
  label: 'Size of each copy',
  choices: sizes.map(({ value, label, detail }) => ({ value, label, detail })),
  start: sizes[0].value,
  cards: true,
  editable: true,
});

const memoryOf = (gb: number) => (gb < 1 ? `${gb * 1024}Mi` : `${gb}Gi`);

const sizeCalled = (sizes: Size[], value: string) => sizes.find(s => s.value === value)!;

export function resourcesOf(sizes: Size[], value: string) {
  const { memory, cpu, cpuLimit } = sizeCalled(sizes, value);
  const amount = memoryOf(memory);
  // As much set aside as it may take: a database that runs out of memory is stopped.
  return {
    requests: { cpu, memory: amount },
    limits: { cpu: cpuLimit, memory: amount },
  };
}

export const sizeOf = (sizes: Size[], resources: any): string =>
  sizes.find(s => {
    const made = resourcesOf(sizes, s.value);
    return (
      bytesOf(resources?.limits?.memory) === bytesOf(made.limits.memory) &&
      String(resources?.requests?.cpu) === made.requests.cpu
    );
  })?.value ?? CUSTOM;

export const memoryEach = (sizes: Size[], form: Form) =>
  sizes.find(s => s.value === form.size)?.memory ?? 0;

/** Disk of each copy. Disks can grow, never shrink. */
export const storageField = (start: number, hint?: string): NumberField => ({
  type: 'number',
  key: 'storage',
  label: 'Disk of each copy',
  start,
  min: 1,
  max: 500,
  unit: 'GB',
  hint,
  editable: true,
  problem: (value, _form, { before }) =>
    before && Number(value) < Number(before.storage)
      ? `It has ${before.storage} GB now, and a disk cannot be made smaller.`
      : null,
});

export const diskOf = (form: Form) => `${Number(form.storage)}Gi`;

/** A disk's size in GB, for the form. */
export const gigabytes = (quantity: unknown) => Math.ceil((bytesOf(quantity) ?? 0) / 2 ** 30);

export const without = <T>(all: Record<string, T>, ...keys: string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([key]) => !keys.includes(key)));

/** Where an object goes, and that it was ordered here is added when it is written. */
export const meta = (form: Form, suffix = '') => ({
  name: `${form.name}${suffix}`,
  namespace: form.namespace,
});

export const ofKind = (objects: KubeObject[], kind: string) => objects.find(o => o.kind === kind);

/** Copies on different servers where there are enough, so one failing takes down one copy. */
export const apart = (matchLabels: Record<string, string>) => ({
  podAntiAffinity: {
    preferredDuringSchedulingIgnoredDuringExecution: [
      {
        weight: 100,
        podAffinityTerm: {
          topologyKey: 'kubernetes.io/hostname',
          labelSelector: { matchLabels },
        },
      },
    ],
  },
});

/** A comma-separated list of namespaces, where nothing means all of them. */
export const listed = (names: string | undefined) => {
  const all = (names ?? '')
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);
  return (namespace: string) => !all.length || all.includes(namespace);
};

export const ONE_COPY = 'With one copy it is away for a moment whenever its server restarts.';
