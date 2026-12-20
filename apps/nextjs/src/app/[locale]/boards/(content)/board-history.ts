import { getDeckCardsForEdit, updateContainerDeck } from "@homarr/boards/deck";

import type { Board, ContainerSection } from "../_types";

const containers = (board: Board) =>
  board.sections.filter((section): section is ContainerSection => section.kind === "container");

export const lostLayoutDestination = (previous: Board, next: Board) => {
  if (previous.sections === next.sections) return false;
  const sections = new Map(next.sections.map((section) => [section.id, section]));
  return previous.sections.some((section) => {
    const current = sections.get(section.id);
    if (!current || current.kind !== section.kind) return true;
    if (section === current || section.kind !== "container" || current.kind !== "container") return false;
    const cards = current.options.smart?.states;
    return section.options.smart?.states.some(({ id }) => !cards?.some((card) => card.id === id));
  });
};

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

export const restoreLayout = (current: Board, snapshot: Board): Board | null => {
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
    const next = updateContainerDeck(restored, section.id, { type: "restore", cards });
    // A rejected deck change returns its input. Abort the entire history step.
    if (next === restored) return null;
    restored = next;
  }
  return restored;
};
