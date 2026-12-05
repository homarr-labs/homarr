import { z } from "zod/v4";

export const deckCardLimit = 32;
export const deckCardItemLimit = 128;

export const deckIndicators = ["fill", "dots", "count", "bar", "none"] as const;
export const deckTransitions = ["roll", "fade", "none"] as const;
export const deckFirstCards = ["first", "lastViewed", "random"] as const;

export const deckCardSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().trim().max(64).default(""),
  itemIds: z.array(z.string().min(1).max(128)).max(deckCardItemLimit).default([]),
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
          ctx.addIssue({ code: "custom", message: "Deck card IDs must be unique", path: ["states", cardIndex, "id"] });
        }
        cardIds.add(card.id);
        card.itemIds.forEach((itemId, itemIndex) => {
          if (itemIds.has(itemId)) {
            ctx.addIssue({
              code: "custom",
              message: "An item can belong to only one card of a deck",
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
