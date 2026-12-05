import type { ContainerDeckOptions } from "@homarr/validation/container-deck";
import { containerDeckOptionsSchema, deckCardItemLimit, deckCardLimit } from "@homarr/validation/container-deck";

import type { Board, ContainerSection } from "./layout-data";

export interface DeckCard {
  id: string;
  title: string;
  itemIds: readonly string[];
}

export type DeckOptions = Omit<ContainerDeckOptions, "enabled" | "states">;

export interface ContainerDeck {
  sectionId: string;
  cards: DeckCard[];
  options: DeckOptions;
}

export interface ItemDestination {
  sectionId: string;
  cardId?: string;
}

export type DeckChange =
  | { type: "add"; card: { id: string; title: string }; firstCard?: { id: string; title: string } }
  | { type: "rename"; cardId: string; title: string }
  | { type: "remove"; cardId: string }
  | { type: "assign"; cardId: string; itemIds: readonly string[] }
  | { type: "reorder"; cardId: string; toIndex: number };

export type DeckPlacement =
  | { status: "section" }
  | { status: "card"; cardId: string; itemIds: readonly string[] }
  | { status: "rejected"; reason: "missingCard" | "cardFull" };

interface DeckSectionLike {
  kind: string;
  options?: unknown;
}

const getStoredDeck = (section: DeckSectionLike): ContainerDeckOptions | undefined => {
  if (section.kind !== "container" || typeof section.options !== "object" || section.options === null) return;
  if (!("smart" in section.options)) return;
  const deck = (section.options as { smart?: ContainerDeckOptions }).smart;
  if (!deck?.enabled || deck.states.length === 0) return;
  return deck;
};

export const isContainerDeck = (section: DeckSectionLike) => getStoredDeck(section) !== undefined;

const getMemberIds = (board: Board, sectionId: string) => {
  const memberIds: string[] = [];
  for (const item of board.items) {
    if (item.layouts.some((layout) => layout.sectionId === sectionId)) memberIds.push(item.id);
  }
  return memberIds;
};

const resolveCards = (stored: ContainerDeckOptions, memberIds: readonly string[]): DeckCard[] => {
  const members = new Set(memberIds);
  const assigned = new Set<string>();
  const cards = stored.states.map((card) => {
    const itemIds = card.itemIds.filter((itemId) => {
      if (!members.has(itemId) || assigned.has(itemId)) return false;
      assigned.add(itemId);
      return true;
    });
    return { id: card.id, title: card.title, itemIds };
  });
  const unassigned = memberIds.filter((itemId) => !assigned.has(itemId));
  for (const card of cards) {
    if (unassigned.length === 0) break;
    const room = deckCardItemLimit - card.itemIds.length;
    if (room > 0) card.itemIds.push(...unassigned.splice(0, room));
  }
  return cards;
};

const findContainer = (board: Board, sectionId: string) =>
  board.sections.find(
    (section): section is ContainerSection => section.id === sectionId && section.kind === "container",
  );

const deckCache = new WeakMap<Board, Map<string, ContainerDeck | null>>();

export const getContainerDeck = (board: Board, sectionId: string): ContainerDeck | null => {
  const cached = deckCache.get(board);
  if (cached?.has(sectionId)) return cached.get(sectionId) ?? null;
  const section = findContainer(board, sectionId);
  const stored = section && getStoredDeck(section);
  let deck: ContainerDeck | null = null;
  if (stored) {
    const { enabled: _enabled, states: _states, ...options } = stored;
    deck = { sectionId, cards: resolveCards(stored, getMemberIds(board, sectionId)), options };
  }
  const byBoard = cached ?? new Map<string, ContainerDeck | null>();
  byBoard.set(sectionId, deck);
  deckCache.set(board, byBoard);
  return deck;
};

export const resolveDeckPlacement = (board: Board, destination: ItemDestination, itemId?: string): DeckPlacement => {
  const deck = getContainerDeck(board, destination.sectionId);
  if (!deck) return { status: "section" };
  const card = deck.cards.find(({ id }) => id === destination.cardId);
  if (!card) return { status: "rejected", reason: "missingCard" };
  const itemIds = card.itemIds.filter((id) => id !== itemId);
  if (itemIds.length >= deckCardItemLimit) return { status: "rejected", reason: "cardFull" };
  return { status: "card", cardId: card.id, itemIds };
};

const applyChange = (cards: DeckCard[], memberIds: readonly string[], change: DeckChange): DeckCard[] | null => {
  const index = cards.findIndex(({ id }) => "cardId" in change && id === change.cardId);
  switch (change.type) {
    case "add": {
      if (cards.some(({ id }) => id === change.card.id)) return null;
      const existing: DeckCard[] =
        cards.length === 0 && change.firstCard ? [{ ...change.firstCard, itemIds: memberIds }] : cards;
      if (existing.length >= deckCardLimit) return null;
      return [...existing, { ...change.card, itemIds: [] }];
    }
    case "rename":
      if (index < 0) return null;
      return cards.map((card, cardIndex) => (cardIndex === index ? { ...card, title: change.title } : card));
    case "remove": {
      const card = cards[index];
      if (!card) return null;
      if (cards.length === 1) return [];
      if (card.itemIds.length > 0) return null;
      return cards.filter((_, cardIndex) => cardIndex !== index);
    }
    case "assign": {
      if (index < 0) return null;
      const moving = new Set(change.itemIds);
      const next = cards.map((card) => ({ ...card, itemIds: card.itemIds.filter((id) => !moving.has(id)) }));
      const target = next[index];
      if (!target || target.itemIds.length + moving.size > deckCardItemLimit) return null;
      next[index] = { ...target, itemIds: [...target.itemIds, ...moving] };
      return next;
    }
    case "reorder": {
      const card = cards[index];
      if (!card) return null;
      const toIndex = Math.max(0, Math.min(change.toIndex, cards.length - 1));
      const next = cards.filter((_, cardIndex) => cardIndex !== index);
      next.splice(toIndex, 0, card);
      return next;
    }
  }
};

export const updateContainerDeck = (board: Board, sectionId: string, change: DeckChange): Board => {
  const section = findContainer(board, sectionId);
  if (!section) return board;
  const memberIds = getMemberIds(board, sectionId);
  const stored = section.options.smart;
  const current = getStoredDeck(section) ? resolveCards(stored as ContainerDeckOptions, memberIds) : [];
  const cards = applyChange(current, memberIds, change);
  if (!cards) return board;
  const smart = containerDeckOptionsSchema.parse({
    ...stored,
    enabled: cards.length > 0,
    states: cards.map(({ id, title, itemIds }) => ({ id, title, itemIds: [...itemIds] })),
  });
  return {
    ...board,
    sections: board.sections.map((candidate) =>
      candidate.id === sectionId && candidate.kind === "container"
        ? { ...candidate, options: { ...candidate.options, smart } }
        : candidate,
    ),
  };
};
