interface LayoutWithId {
  id: string;
}

/**
 * Saving layouts replaces the stored list, so a form opened before another session added a layout
 * would delete it. Keep stored layouts this form never loaded; only layouts removed here are deleted.
 */
export const getLayoutsToSave = <TLayout extends LayoutWithId>(
  submittedLayouts: TLayout[],
  loadedLayouts: readonly LayoutWithId[],
  storedLayouts: readonly TLayout[],
) => {
  const loadedLayoutIds = new Set(loadedLayouts.map(({ id }) => id));
  return [...submittedLayouts, ...storedLayouts.filter(({ id }) => !loadedLayoutIds.has(id))];
};
