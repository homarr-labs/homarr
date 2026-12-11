/** Missing hours stay gaps in the graph, so a line only appears between two consecutive hours. */
export const hasDrawableHistory = (history: readonly (number | null)[]) =>
  history.slice(1).some((players, index) => players !== null && history[index] !== null);
