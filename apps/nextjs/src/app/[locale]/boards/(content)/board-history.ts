import { getDeckCardsForEdit, updateContainerDeck } from "@homarr/boards/deck";

import type { Board, ContainerSection } from "../_types";

const containers = (board: Board) =>
  board.sections.filter((section): section is ContainerSection => section.kind === "container");

// The updater structurally shares unchanged layouts, including on widget option edits.
export const hasLayoutChange = (previous: Board, next: Board) => {
  if (previous.items.length !== next.items.length) return true;
  if (
    previous.items.some((item, index) => {
      const current = next.items[index];
      return item.id !== current?.id || item.layouts !== current.layouts;
    })
  )
    return true;
  if (previous.sections === next.sections) return false;

  const byId = new Map(containers(previous).map((section) => [section.id, section]));
  return containers(next).some((section) => {
    const original = byId.get(section.id);
    if (!original || original === section) return false;
    if (original.layouts !== section.layouts) return true;
    const cards = original.options.smart?.states;
    return section.options.smart?.states.some((card) => {
      const previousCard = cards?.find(({ id }) => id === card.id);
      return previousCard && previousCard.itemIds !== card.itemIds;
    });
  });
};

export const restoreLayout = (current: Board, snapshot: Board): Board => {
  const currentItems = new Map(current.items.map((item) => [item.id, item]));
  const savedContainers = new Map(containers(snapshot).map((section) => [section.id, section]));
  let restored: Board = {
    ...current,
    // Use the saved definition only when bringing a removed item back.
    items: snapshot.items.map((saved) => {
      const item = currentItems.get(saved.id) ?? saved;
      return { ...item, layouts: saved.layouts };
    }),
    sections: current.sections.map((section) => {
      if (section.kind !== "container") return section;
      const saved = savedContainers.get(section.id);
      return saved ? { ...section, layouts: saved.layouts } : section;
    }),
  };

  for (const section of savedContainers.values()) {
    if (!section.options.smart?.states.length) continue;
    const cards = getDeckCardsForEdit(snapshot, section.id).map(({ id, itemIds }) => ({ cardId: id, itemIds }));
    restored = updateContainerDeck(restored, section.id, { type: "restore", cards });
  }
  return restored;
};
