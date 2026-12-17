import type { DeckCard } from "@homarr/boards/deck";

import type { Board } from "~/app/[locale]/boards/_types";

export type DeckCardScope = Pick<DeckCard, "itemIds" | "holdsContainers">;

export const getSectionElements = (
  board: Board,
  { sectionId, layoutId, card }: { sectionId: string; layoutId: string; card?: DeckCardScope },
) => {
  const containers = !card || card.holdsContainers ? board.sections : [];
  const containersOfSection = containers
    .filter((section) => section.kind === "container")
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    .map(({ layouts, ...section }) => ({ ...section, ...layouts.find((layout) => layout.layoutId === layoutId)! }))
    .filter((section) => section.parentSectionId === sectionId);
  const items = board.items
    .map(({ layouts, ...item }) => ({
      ...item,
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      ...layouts.find((layout) => layout.layoutId === layoutId)!,
    }))
    .filter((item) => item.sectionId === sectionId && (!card || card.itemIds.includes(item.id)));

  return [...items, ...containersOfSection];
};
