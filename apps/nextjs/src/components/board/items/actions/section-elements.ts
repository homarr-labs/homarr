import type { Board } from "~/app/[locale]/boards/_types";

export const getSectionElements = (
  board: Board,
  { sectionId, layoutId, itemIds }: { sectionId: string; layoutId: string; itemIds?: readonly string[] },
) => {
  const containersOfSection = board.sections
    .filter((section) => section.kind === "container")
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    .map(({ layouts, ...section }) => ({ ...section, ...layouts.find((layout) => layout.layoutId === layoutId)! }))
    .filter((section) => section.parentSectionId === sectionId);
  const allowedItems = itemIds && new Set(itemIds);
  const items = board.items
    .map(({ layouts, ...item }) => ({
      ...item,
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      ...layouts.find((layout) => layout.layoutId === layoutId)!,
    }))
    .filter((item) => item.sectionId === sectionId && (!allowedItems || allowedItems.has(item.id)));

  return [...items, ...containersOfSection];
};
