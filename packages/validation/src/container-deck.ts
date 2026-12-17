import { z } from "zod/v4";

import { createCustomErrorParams } from "./form/i18n";

export const deckCardLimit = 32;
export const deckCardItemLimit = 128;
const deckCardTitleLimit = 64;

export const deckIndicators = ["fill", "dots", "count", "bar", "none"] as const;
export const deckTransitions = ["roll", "fade", "none"] as const;
export const deckFirstCards = ["first", "lastViewed", "random"] as const;

export const deckCardSchema = z.object({
  id: z.string().min(1).max(128),
  title: z
    .string()
    .trim()
    .pipe(z.string().max(deckCardTitleLimit))
    .default("")
    .describe(`At most ${deckCardTitleLimit} characters after trimming leading and trailing whitespace.`),
  itemIds: z.array(z.string().min(1).max(128)).max(deckCardItemLimit).default([]),
  enabled: z.boolean().optional(),
});

const legacyRotatingModes = new Set(["timed", "smart", "hybrid"]);

const readLegacyRotation = (value: unknown) => {
  if (typeof value !== "object" || value === null || "rotate" in value || !("mode" in value)) return value;
  return { ...value, rotate: legacyRotatingModes.has(String(value.mode)) };
};

export const containerDeckOptionsSchema = z.preprocess(
  readLegacyRotation,
  z
    .object({
      enabled: z.boolean().default(false),
      rotate: z.boolean().default(false),
      intervalSeconds: z.number().int().min(3).max(3600).default(10),
      pauseOnHover: z.boolean().default(true),
      resumeAfterSeconds: z.number().int().min(0).max(3600).default(20),
      firstCard: z.enum(deckFirstCards).default("first"),
      transition: z.enum(deckTransitions).default("roll"),
      indicator: z.enum(deckIndicators).default("fill"),
      showTitle: z.boolean().default(true),
      states: z.array(deckCardSchema).max(deckCardLimit).default([]),
    })
    .superRefine((options, ctx) => {
      const cardIds = new Set<string>();
      const itemIds = new Set<string>();
      options.states.forEach((card, cardIndex) => {
        if (cardIds.has(card.id)) {
          ctx.addIssue({
            code: "custom",
            params: createCustomErrorParams({ key: "deckCardIdsUnique", params: {} }),
            path: ["states", cardIndex, "id"],
          });
        }
        cardIds.add(card.id);
        card.itemIds.forEach((itemId, itemIndex) => {
          if (itemIds.has(itemId)) {
            ctx.addIssue({
              code: "custom",
              params: createCustomErrorParams({ key: "deckItemOnOneCard", params: {} }),
              path: ["states", cardIndex, "itemIds", itemIndex],
            });
          }
          itemIds.add(itemId);
        });
      });
    }),
);

export type DeckCardOptions = z.infer<typeof deckCardSchema>;
export type ContainerDeckOptions = z.infer<typeof containerDeckOptionsSchema>;
export type DeckIndicatorKind = (typeof deckIndicators)[number];
export type DeckTransition = (typeof deckTransitions)[number];
export type DeckFirstCard = (typeof deckFirstCards)[number];

export interface ResolvedDeckCard {
  id: string;
  title: string;
  itemIds: string[];
}

export const resolveDeckCards = (
  cards: readonly DeckCardOptions[],
  memberIds: readonly string[],
): ResolvedDeckCard[] => {
  const members = new Set(memberIds);
  const assigned = new Set<string>();
  const resolved = cards.map((card) => ({
    id: card.id,
    title: card.title,
    itemIds: card.itemIds.filter((itemId) => {
      if (!members.has(itemId) || assigned.has(itemId)) return false;
      assigned.add(itemId);
      return true;
    }),
  }));
  const unassigned = memberIds.filter((itemId) => !assigned.has(itemId));
  const eligible = resolved.filter((_, index) => cards[index]?.enabled !== false);
  for (const card of [...eligible, ...resolved]) {
    if (unassigned.length === 0) break;
    const room = deckCardItemLimit - card.itemIds.length;
    if (room > 0) card.itemIds.push(...unassigned.splice(0, room));
  }
  resolved.at(-1)?.itemIds.push(...unassigned);
  return resolved;
};

interface DeckLayerSection {
  id: string;
  kind: string;
  options?: unknown;
}

interface DeckLayerElement {
  id: string;
  type: "item" | "section";
  sectionId: string;
}

interface DeckLayerItem {
  id: string;
  layouts: readonly { sectionId: string }[];
}

const getDeckLayerKey = ({ sectionId, type, id }: DeckLayerElement) => JSON.stringify([sectionId, type, id]);

export const createDeckLayerResolver = (
  sections: readonly DeckLayerSection[],
  items: readonly DeckLayerItem[],
  elements: readonly DeckLayerElement[],
) => {
  const layers = new Map<string, string>();
  for (const section of sections) {
    if (section.kind !== "container" || typeof section.options !== "object" || section.options === null) continue;
    if (!("smart" in section.options)) continue;
    const deck = containerDeckOptionsSchema.safeParse(section.options.smart);
    if (!deck.success || !deck.data.enabled || deck.data.states.length === 0) continue;
    const members = elements.filter((element) => element.sectionId === section.id);
    const itemIds = new Set(
      items.filter((item) => item.layouts.some((layout) => layout.sectionId === section.id)).map(({ id }) => id),
    );
    for (const member of members) {
      if (member.type === "item") itemIds.add(member.id);
    }
    const cards = resolveDeckCards(deck.data.states, [...itemIds]);
    for (const card of cards) {
      for (const id of card.itemIds) layers.set(getDeckLayerKey({ sectionId: section.id, type: "item", id }), card.id);
    }
    const firstCardId = cards[0]?.id;
    if (!firstCardId) continue;
    for (const member of members) {
      if (member.type === "section") layers.set(getDeckLayerKey(member), firstCardId);
    }
  }
  if (layers.size === 0) return undefined;
  return (element: DeckLayerElement) => layers.get(getDeckLayerKey(element)) ?? null;
};

export const getDeckMembershipSignature = (
  sections: readonly DeckLayerSection[],
  items: readonly DeckLayerItem[],
  elements: readonly DeckLayerElement[],
) => {
  const getLayer = createDeckLayerResolver(sections, items, elements);
  if (!getLayer) return null;
  const entries = elements.flatMap((element) => {
    const cardId = getLayer(element);
    if (cardId === null) return [];
    return [JSON.stringify([element.sectionId, element.type, element.id, cardId])];
  });
  if (entries.length === 0) return null;
  return JSON.stringify(entries.toSorted());
};

export const keepStoredCardFlags = <TCard extends { id: string }>(
  cards: readonly TCard[],
  stored: readonly DeckCardOptions[],
) => {
  const enabledById = new Map(
    stored.flatMap(({ id, enabled }) => (enabled === undefined ? [] : [[id, enabled] as const])),
  );
  return cards.map((card) => {
    const enabled = enabledById.get(card.id);
    if (enabled === undefined) return card;
    return { ...card, enabled };
  });
};

export const canonicalizeDeckCards = (cards: readonly DeckCardOptions[], memberIds: readonly string[]) =>
  keepStoredCardFlags(resolveDeckCards(cards, memberIds), cards);

export const pruneDeckCards = (cards: readonly DeckCardOptions[], memberIds: readonly string[]) => {
  const members = new Set(memberIds);
  return cards.map((card) => ({ ...card, itemIds: card.itemIds.filter((itemId) => members.has(itemId)) }));
};

export const remapDeckCards = (cards: readonly DeckCardOptions[], itemIds: ReadonlyMap<string, string>) =>
  cards.map((card) => ({
    ...card,
    itemIds: card.itemIds.flatMap((itemId) => {
      const mapped = itemIds.get(itemId);
      return mapped ? [mapped] : [];
    }),
  }));
