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
    if (!original) return true;
    if (original === section) return false;
    if (original.layouts !== section.layouts) return true;
    const cards = original.options.smart?.states ?? [];
    const nextCards = section.options.smart?.states ?? [];
    if (cards.length !== nextCards.length) return true;
    return nextCards.some((card, index) => {
      const previousCard = cards[index];
      return (
        previousCard?.id !== card.id ||
        previousCard.itemIds.length !== card.itemIds.length ||
        previousCard.itemIds.some((id, itemIndex) => id !== card.itemIds[itemIndex])
      );
    });
  });
};

const restoreContainer = (current: ContainerSection, saved: ContainerSection): ContainerSection => {
  const section = { ...current, layouts: saved.layouts };
  const deck = current.options.smart;
  const snapshot = saved.options.smart;
  if (deck === snapshot) return section;

  // Restore the card list before assigning items. Keep titles, flags and
  // rotation preferences edited since the layout change.
  if (!snapshot) {
    const { smart: _smart, ...options } = current.options;
    return { ...section, options };
  }
  if (!deck) return { ...section, options: { ...current.options, smart: snapshot } };
  const existing = new Map(deck.states.map((card) => [card.id, card]));
  const states = snapshot.states.map((card) => existing.get(card.id) ?? card);
  const enabled = states.length && deck.states.length ? deck.enabled : snapshot.enabled;
  return { ...section, options: { ...current.options, smart: { ...deck, enabled, states } } };
};

export const restoreLayout = (current: Board, snapshot: Board): Board | null => {
  const currentItems = new Map(current.items.map((item) => [item.id, item]));
  const savedContainers = containers(snapshot);
  const missing = new Map(savedContainers.map((section) => [section.id, section]));
  const sections: Board["sections"] = [];
  for (const section of current.sections) {
    if (section.kind !== "container") {
      sections.push(section);
      continue;
    }
    const saved = missing.get(section.id);
    if (!saved) continue;
    sections.push(restoreContainer(section, saved));
    missing.delete(section.id);
  }
  // New containers are appended by the board editor.
  sections.push(...missing.values());
  let restored: Board = {
    ...current,
    // Use the saved definition only when bringing a removed item back.
    items: snapshot.items.map((saved) => {
      const item = currentItems.get(saved.id) ?? saved;
      return { ...item, layouts: saved.layouts };
    }),
    sections,
  };

  for (const section of savedContainers) {
    if (!section.options.smart?.states.length) continue;
    const cards = getDeckCardsForEdit(snapshot, section.id).map(({ id, itemIds }) => ({ cardId: id, itemIds }));
    const next = updateContainerDeck(restored, section.id, { type: "restore", cards });
    // A rejected deck change returns its input. Abort the entire history step.
    if (next === restored) return null;
    restored = next;
  }
  return restored;
};
