/**
 * Puts one of a plugin's entries at the top of the cluster's menu.
 *
 * Headlamp has no setting for this: it adds what plugins register after its own
 * entries. What it does let a plugin do is look at each entry in turn and change
 * it. So the first filter finds ours, and the second, which Headlamp runs right
 * after it, writes ours over the first entry and each of the others one place
 * further down, until it reaches the place ours was in.
 *
 * Entries are changed in place, because Headlamp up to 0.43 only looks at
 * whether a filter returned something, and later ones copy the entry after the
 * filter has run. Both build the menu anew every time, so nothing adds up.
 *
 * With "sort sidebar items alphabetically" on in Headlamp's settings, that order
 * is applied afterwards and wins.
 */
export interface MenuEntry {
  name: string;
  subList?: MenuEntry[];
}

type MenuFilter = (entry: MenuEntry) => MenuEntry;

/** Tells entries at the top level from those below them, as filters are not told. */
function levels() {
  const children = new WeakSet<MenuEntry>();
  const remember = (entry: MenuEntry) =>
    entry.subList?.forEach(child => {
      children.add(child);
      remember(child);
    });
  const isTop = (entry: MenuEntry) => {
    remember(entry);
    return !children.has(entry);
  };
  return { isTop, remember };
}

function overwrite(entry: MenuEntry, content: MenuEntry) {
  Object.keys(entry).forEach(key => delete (entry as any)[key]);
  Object.assign(entry, content);
}

/** The two filters that do it, to register in this order. */
export function toTop(name: string): [MenuFilter, MenuFilter] {
  /** Ours, once found, and then whatever had to make place. */
  let next: MenuEntry | null = null;
  const { isTop, remember } = levels();

  return [
    entry => {
      if (isTop(entry) && entry.name === name) {
        next = { ...entry };
      }
      return entry;
    },
    entry => {
      if (isTop(entry) && next) {
        const pushedOut = { ...entry };
        // What is below it can come by before the place it was in does.
        remember(next);
        overwrite(entry, next);
        next = pushedOut.name === name ? null : pushedOut;
      }
      return entry;
    },
  ];
}
