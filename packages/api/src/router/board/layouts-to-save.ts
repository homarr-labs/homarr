import { isDeepStrictEqual } from "node:util";

export const getLayoutsToSave = <TLayout extends { id: string }>(
  submittedLayouts: readonly TLayout[],
  loadedLayouts: readonly TLayout[],
  storedLayouts: readonly TLayout[],
) => {
  const submitted = new Map(submittedLayouts.map((layout) => [layout.id, layout]));
  const stored = new Map(storedLayouts.map((layout) => [layout.id, layout]));
  for (const original of loadedLayouts) {
    const current = stored.get(original.id);
    const edited = submitted.get(original.id);
    if (!current && edited) return null;
    if (isDeepStrictEqual(current, original) || isDeepStrictEqual(current, edited)) continue;
    if (!current || !isDeepStrictEqual(edited, original)) return null;
    submitted.set(original.id, current);
  }

  const loaded = new Set(loadedLayouts.map(({ id }) => id));
  return [...submitted.values(), ...storedLayouts.filter(({ id }) => !loaded.has(id))];
};
