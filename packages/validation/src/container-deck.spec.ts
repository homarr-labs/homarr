import { describe, expect, test } from "vitest";

import {
  createDeckLayerResolver,
  deckCardItemLimit,
  getDeckMembershipSignature,
  resolveDeckCards,
} from "./container-deck";

const card = (id: string, itemIds: string[] = [], enabled?: boolean) => ({ id, title: "", itemIds, enabled });

describe("resolveDeckCards", () => {
  test("keeps listed members once, drops non-members and adds unlisted members to the first card with room", () => {
    const cards = [card("a", ["x", "gone", "y"]), card("b", ["y", "z"])];

    expect(resolveDeckCards(cards, ["x", "y", "z", "new"])).toEqual([
      { id: "a", title: "", itemIds: ["x", "y", "new"] },
      { id: "b", title: "", itemIds: ["z"] },
    ]);
  });

  test("prefers cards without the legacy enabled: false flag for unlisted members", () => {
    const cards = [card("a", [], false), card("b")];

    expect(resolveDeckCards(cards, ["new"]).map(({ itemIds }) => itemIds)).toEqual([[], ["new"]]);
  });

  test("moves unlisted members to the next card once a card reaches the item limit", () => {
    const full = Array.from({ length: deckCardItemLimit }, (_, index) => `item-${index}`);

    const resolved = resolveDeckCards([card("a", full), card("b")], [...full, "new"]);

    expect(resolved.map(({ itemIds }) => itemIds.length)).toEqual([deckCardItemLimit, 1]);
    expect(resolved[1]?.itemIds).toEqual(["new"]);
  });
});

describe("deck layers", () => {
  const items = [{ id: "item", layouts: [{ sectionId: "container" }] }];
  const element = { id: "item", type: "item" as const, sectionId: "container" };
  const elements = [element];

  test("leave plain containers without a layer or membership signature", () => {
    const sections = [{ id: "container", kind: "container", options: { title: "Plain" } }];

    expect(createDeckLayerResolver(sections, items, elements)).toBeUndefined();
    expect(getDeckMembershipSignature(sections, items, elements)).toBeNull();
  });

  test("assign deck members to their card layer", () => {
    const sections = [
      {
        id: "container",
        kind: "container",
        options: { smart: { enabled: true, states: [card("first"), card("second", ["item"])] } },
      },
    ];

    expect(createDeckLayerResolver(sections, items, elements)?.(element)).toBe("second");
  });
});
