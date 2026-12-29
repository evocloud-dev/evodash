/** Where a service can go on this cluster, and the questions that come of it. */
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { ChoiceField, Field, Form, TextField } from '../clouds/types';
import { CUSTOM } from '../services/shared';
import { Service } from '../services/types';

/** A StorageClass. */
export interface Disks {
  name: string;
  isDefault: boolean;
  /** A disk can be made bigger later. */
  canGrow: boolean;
}

/** Null where the user may not look. */
export interface Room {
  namespaces: string[] | null;
  disks: Disks[] | null;
}

const DEFAULT = 'storageclass.kubernetes.io/is-default-class';

const items = (path: string): Promise<any[] | null> =>
  request(path).then(
    list => list?.items ?? [],
    () => null
  );

/** Those an app may be in, or null where the user may not look. */
export const findNamespaces = async (): Promise<string[] | null> =>
  (await items('/api/v1/namespaces'))
    ?.filter(n => n.status?.phase !== 'Terminating')
    .map(n => n.metadata.name as string)
    .filter(name => !name.startsWith('kube-')) ?? null;

export async function findRoom(): Promise<Room> {
  const [namespaces, classes] = await Promise.all([
    findNamespaces(),
    items('/apis/storage.k8s.io/v1/storageclasses'),
  ]);
  return {
    namespaces,
    disks:
      classes?.map(c => ({
        name: c.metadata.name,
        isDefault: c.metadata.annotations?.[DEFAULT] === 'true',
        canGrow: !!c.allowVolumeExpansion,
      })) ?? null,
  };
}

const picked = (value: string) => (value ? null : 'Pick one.');

function namespaceField(
  { program }: Service,
  { namespaces }: Room,
  serves: (namespace: string) => boolean
): ChoiceField | TextField {
  const field = { key: 'namespace', label: 'Namespace' };
  const outside = (value: string) =>
    serves(value) ? null : `${program.name} does not look after this one on this cluster.`;
  if (!namespaces) {
    return {
      ...field,
      type: 'text',
      hint: 'The one your app runs in, so it can read the login.',
      problem: value => outside(value.trim()),
    };
  }
  const usable = namespaces.filter(serves);
  const choices = usable.map(name => ({ value: name, label: name }));
  return {
    ...field,
    type: 'choice',
    choices: usable.length === 1 ? choices : [{ value: '', label: 'Pick one' }, ...choices],
    hint:
      usable.length < namespaces.length
        ? `On this cluster ${program.name} only looks after ${
            usable.length === 1 ? 'this one' : 'these'
          }. An admin can change that.`
        : 'Pick the one your app runs in, so it can read the login.',
    problem: value =>
      usable.length
        ? picked(value)
        : `${program.name} looks after no namespace you can use. Ask an admin.`,
  };
}

/** Asked only where there is something to choose, or nothing at all. */
function disksField({ disks }: Room): ChoiceField[] {
  const usual = disks?.find(d => d.isDefault);
  if (!disks || (usual && disks.length === 1)) {
    return [];
  }
  return [
    {
      type: 'choice',
      key: 'disks',
      label: 'Kind of disk',
      choices: [
        { value: '', label: usual ? `The usual one (${usual.name})` : 'Pick one' },
        ...disks.filter(d => d !== usual).map(({ name }) => ({ value: name, label: name })),
      ],
      problem: value =>
        !disks.length
          ? 'This cluster has no disks to hand out. An admin has to add a StorageClass first.'
          : usual
          ? null
          : picked(value),
    },
  ];
}

/**
 * What the form of a service asks on this cluster.
 *
 * `before` is what there is when changing one. A setting made elsewhere is then
 * offered as it is, so saving something else does not change it.
 */
export function questionsOf(
  service: Service,
  room: Room,
  serves: (namespace: string) => boolean,
  before: Form | null
): Field[] {
  const isStuck = (form: Form) => {
    const used = room.disks?.find(d => (form.disks ? d.name === form.disks : d.isDefault));
    return !!used && !used.canGrow;
  };
  const fields = service.fields.map((field): Field => {
    if (field.key === 'storage') {
      const { hint } = field;
      return {
        ...field,
        editable: field.editable && !(before && isStuck(before)),
        hint: form =>
          [
            typeof hint === 'function' ? hint(form) : hint,
            isStuck(form) && 'Disks on this cluster cannot be made bigger later.',
          ]
            .filter(Boolean)
            .join(' '),
      };
    }
    const now = before?.[field.key];
    return field.type === 'choice' && now && !field.choices.some(c => c.value === now)
      ? {
          ...field,
          choices: [
            { value: now, label: now === CUSTOM ? 'As it is now' : now, detail: 'Set elsewhere.' },
            ...field.choices,
          ],
        }
      : field;
  });
  return before ? fields : [namespaceField(service, room, serves), ...fields, ...disksField(room)];
}
