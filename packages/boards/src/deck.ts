import type { ContainerDeckOptions } from "@homarr/validation/container-deck";
import {
  canonicalizeDeckCards,
  containerDeckOptionsSchema,
  deckCardItemLimit,
  deckCardLimit,
  keepStoredCardFlags,
  pruneDeckCards,
  resolveDeckCards,
} from "@homarr/validation/container-deck";

import type { Board, ContainerSection } from "./layout-data";

export interface DeckCard {
  id: string;
  title: string;
  itemIds: readonly string[];
  holdsContainers: boolean;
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
  layoutId?: string;
}

export interface PlacedEntry {
  id: string;
  type: "item" | "section";
}

export type DeckChange =
  | { type: "enable" }
  | { type: "add"; card: { id: string; title: string }; firstCard?: { id: string; title: string } }
  | { type: "rename"; cardId: string; title: string }
  | { type: "remove"; cardId: string }
  | { type: "assign"; cardId: string; itemIds: readonly string[] }
  | { type: "reorder"; cardId: string; toIndex: number }
  | { type: "restore"; cards: readonly { cardId: string; itemIds: readonly string[] }[] };

export type DeckPlacement =
  | { status: "section" }
  | { status: "card"; cardId: string; itemIds: readonly string[]; holdsContainers: boolean }
  | { status: "rejected" };

export interface DestinationOption {
  key: string;
  destination: ItemDestination;
  card?: DeckCard;
  cardIndex: number;
}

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

const getMemberIds = (board: Board, sectionId: string) =>
  board.items.filter((item) => item.layouts.some((layout) => layout.sectionId === sectionId)).map((item) => item.id);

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
    const { enabled: _enabled, states, ...options } = stored;
    const cards = resolveDeckCards(states, getMemberIds(board, sectionId)).map((card, index) => ({
      ...card,
      holdsContainers: index === 0,
    }));
    deck = { sectionId, cards, options };
  }
  const byBoard = cached ?? new Map<string, ContainerDeck | null>();
  byBoard.set(sectionId, deck);
  deckCache.set(board, byBoard);
  return deck;
};

export const getDeckCardOfEntry = (board: Board, sectionId: string, entry: PlacedEntry) => {
  const cards = getContainerDeck(board, sectionId)?.cards;
  if (entry.type === "section") return cards?.find(({ holdsContainers }) => holdsContainers);
  return cards?.find(({ itemIds }) => itemIds.includes(entry.id));
};

export const getDeckCardTitle = (card: Pick<DeckCard, "title">, index: number, untitled: (index: number) => string) =>
  card.title || untitled(index);

export const getDestinationKey = ({ sectionId, cardId }: ItemDestination) =>
  JSON.stringify([sectionId, cardId ?? null]);

export const getDestinationOptions = (board: Board, sectionId: string): DestinationOption[] => {
  const deck = getContainerDeck(board, sectionId);
  if (!deck) return [{ key: getDestinationKey({ sectionId }), destination: { sectionId }, cardIndex: -1 }];
  return deck.cards.map((card, cardIndex) => {
    const destination = { sectionId, cardId: card.id };
    return { key: getDestinationKey(destination), destination, card, cardIndex };
  });
};

const isNestedIn = (board: Board, sectionId: string, containerId: string, layoutId?: string) =>
  findContainer(board, containerId)?.layouts.some(
    (layout) => layout.parentSectionId === sectionId && (layoutId === undefined || layout.layoutId === layoutId),
  ) ?? false;

const toEntries = (entry?: PlacedEntry | readonly PlacedEntry[]): readonly PlacedEntry[] => {
  if (entry === undefined) return [];
  if ("id" in entry) return [entry];
  return entry;
};

export const resolveDeckPlacement = (
  board: Board,
  destination: ItemDestination,
  entry?: PlacedEntry | readonly PlacedEntry[],
): DeckPlacement => {
  const deck = getContainerDeck(board, destination.sectionId);
  if (!deck) {
    if (destination.cardId === undefined) return { status: "section" };
    return { status: "rejected" };
  }
  const { layoutId } = destination;
  if (
    layoutId !== undefined &&
    (!board.layouts.some(({ id }) => id === layoutId) ||
      !findContainer(board, deck.sectionId)?.layouts.some((layout) => layout.layoutId === layoutId))
  ) {
    return { status: "rejected" };
  }
  const card = deck.cards.find(({ id }) => id === destination.cardId);
  if (!card) return { status: "rejected" };
  const entries = toEntries(entry);
  const entersAsContainer = entries.some(
    ({ id, type }) => type === "section" && (!card.holdsContainers || !isNestedIn(board, deck.sectionId, id, layoutId)),
  );
  if (entersAsContainer) return { status: "rejected" };
  const movingItemIds = new Set(entries.filter(({ type }) => type === "item").map(({ id }) => id));
  const itemIds = card.itemIds.filter((id) => !movingItemIds.has(id));
  let addedCount = movingItemIds.size;
  if (entry === undefined) addedCount = 1;
  if (itemIds.length + addedCount > deckCardItemLimit) return { status: "rejected" };
  return { status: "card", cardId: card.id, itemIds, holdsContainers: card.holdsContainers };
};

type SavedCard = Pick<DeckCard, "id" | "title" | "itemIds">;

export const getDeckCardsForEdit = (board: Board, sectionId: string): readonly SavedCard[] =>
  getContainerDeck(board, sectionId)?.cards ?? findContainer(board, sectionId)?.options.smart?.states ?? [];

const applyChange = (
  cards: readonly SavedCard[],
  memberIds: readonly string[],
  change: Exclude<DeckChange, { type: "enable" }>,
): readonly SavedCard[] | null => {
  const index = cards.findIndex(({ id }) => "cardId" in change && id === change.cardId);
  switch (change.type) {
    case "add": {
      if (cards.some(({ id }) => id === change.card.id)) return null;
      if (cards.length === 0 && memberIds.length > deckCardItemLimit) return null;
      const existing = cards.length === 0 && change.firstCard ? [{ ...change.firstCard, itemIds: memberIds }] : cards;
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
    case "restore": {
      const cardIds = new Set(cards.map(({ id }) => id));
      if (change.cards.some(({ cardId }) => !cardIds.has(cardId))) return null;
      const restoring = new Set(change.cards.flatMap(({ itemIds }) => itemIds));
      const next = cards.map((card) => ({
        ...card,
        itemIds: [
          ...card.itemIds.filter((id) => !restoring.has(id)),
          ...change.cards.filter(({ cardId }) => cardId === card.id).flatMap(({ itemIds }) => itemIds),
        ],
      }));
      if (next.some(({ itemIds }) => itemIds.length > deckCardItemLimit)) return null;
      return next;
    }
  }
};

const withDeckOptions = (board: Board, sectionId: string, smart: ContainerDeckOptions): Board => ({
  ...board,
  sections: board.sections.map((candidate) =>
    candidate.id === sectionId && candidate.kind === "container"
      ? { ...candidate, options: { ...candidate.options, smart } }
      : candidate,
  ),
});

export interface DeckRect {
  xOffset: number;
  yOffset: number;
  width: number;
  height: number;
}

export const doDeckRectsOverlap = (a: DeckRect, b: DeckRect) =>
  a.xOffset < b.xOffset + b.width &&
  a.xOffset + a.width > b.xOffset &&
  a.yOffset < b.yOffset + b.height &&
  a.yOffset + a.height > b.yOffset;

const collidesWithNestedContainers = (board: Board, sectionId: string, itemIds: readonly string[]) => {
  const nested = board.sections.flatMap((section) =>
    section.kind === "container" ? section.layouts.filter((layout) => layout.parentSectionId === sectionId) : [],
  );
  if (nested.length === 0) return false;
  return board.items.some(
    (item) =>
      itemIds.includes(item.id) &&
      item.layouts.some(
        (layout) =>
          layout.sectionId === sectionId &&
          nested.some((container) => container.layoutId === layout.layoutId && doDeckRectsOverlap(layout, container)),
      ),
  );
};

export const updateContainerDeck = (board: Board, sectionId: string, change: DeckChange): Board => {
  const section = findContainer(board, sectionId);
  if (!section) return board;
  const memberIds = getMemberIds(board, sectionId);
  const { smart } = section.options;
  if (change.type === "enable") {
    if (!smart || smart.enabled || smart.states.length === 0) return board;
    const states = canonicalizeDeckCards(smart.states, memberIds);
    const parsed = containerDeckOptionsSchema.safeParse({ ...smart, enabled: true, states });
    if (!parsed.success) return board;
    return withDeckOptions(board, sectionId, parsed.data);
  }
  const current = getDeckCardsForEdit(board, sectionId);
  if (current.length && !smart?.enabled && change.type !== "restore") return board;
  const cards = applyChange(current, memberIds, change);
  if (!cards) return board;
  const firstCard = cards[0];
  if (
    firstCard &&
    firstCard.id !== current[0]?.id &&
    current.length > 0 &&
    collidesWithNestedContainers(board, sectionId, firstCard.itemIds)
  ) {
    return board;
  }
  const parsed = containerDeckOptionsSchema.safeParse({
    ...smart,
    enabled: change.type === "restore" ? smart?.enabled : cards.length > 0,
    states: keepStoredCardFlags(
      cards.map(({ id, title, itemIds }) => ({ id, title, itemIds: itemIds.slice(0, deckCardItemLimit) })),
      smart?.states ?? [],
    ),
  });
  if (!parsed.success) return board;
  return withDeckOptions(board, sectionId, parsed.data);
};

export const pruneContainerDecks = (board: Board): Board => {
  let next = board;
  for (const section of board.sections) {
    if (section.kind !== "container") continue;
    const stored = section.options.smart;
    if (!stored?.states.length) continue;
    const states = pruneDeckCards(stored.states, getMemberIds(board, section.id));
    if (states.every((card, index) => card.itemIds.length === stored.states[index]?.itemIds.length)) continue;
    next = withDeckOptions(next, section.id, { ...stored, states });
  }
  return next;
};
