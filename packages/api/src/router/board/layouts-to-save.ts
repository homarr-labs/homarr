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
    if (!current) {
      if (edited && !isDeepStrictEqual(edited, original)) return null;
      submitted.delete(original.id);
      continue;
    }
    if (isDeepStrictEqual(current, original) || isDeepStrictEqual(current, edited)) continue;
    if (!isDeepStrictEqual(edited, original)) return null;
    submitted.set(original.id, current);
  }

  const loaded = new Set(loadedLayouts.map(({ id }) => id));
  for (const current of storedLayouts) {
    if (loaded.has(current.id)) continue;
    const retry = submitted.get(current.id);
    if (retry && !isDeepStrictEqual(retry, current)) return null;
    submitted.set(current.id, current);
  }
  return [...submitted.values()];
};
