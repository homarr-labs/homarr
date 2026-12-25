import { assert, describe, expect, it } from "vitest";

import { getContainerDeck, updateContainerDeck } from "@homarr/boards/deck";
import { containerDeckOptionsSchema, deckCardItemLimit } from "@homarr/validation/container-deck";

import { BoardMockBuilder } from "~/components/board/items/actions/test/mocks/board-mock";
import { ContainerSectionMockBuilder } from "~/components/board/items/actions/test/mocks/container-section-mock";
import { ItemMockBuilder } from "~/components/board/items/actions/test/mocks/item-mock";
import { addContainerCallback } from "~/components/board/sections/container/actions/add-container";
import { hasLayoutChange, lostLayoutDestination, restoreLayout } from "./board-history";

const board = new BoardMockBuilder()
  .addContainer({ id: "container" })
  .addItem(new ItemMockBuilder({ id: "widget" }).addLayout({ sectionId: "container" }).build())
  .build();
const withCards = updateContainerDeck(board, "container", {
  type: "add",
  firstCard: { id: "first", title: "First" },
  card: { id: "second", title: "Second" },
});

const fullCard = (lastId: string) => {
  const itemIds = [...Array.from({ length: deckCardItemLimit - 1 }, (_, index) => String(index)), lastId];
  const smart = containerDeckOptionsSchema.parse({ enabled: false, states: [{ id: "full", itemIds }] });
  return new BoardMockBuilder()
    .addSection(new ContainerSectionMockBuilder({ id: "container", options: { smart } }).build())
    .addItems(itemIds.map((id) => new ItemMockBuilder({ id }).addLayout({ sectionId: "container" }).build()))
    .build();
};

describe("board layout history", () => {
  it("undoes and redoes a new container without changing existing containers or tabs", () => {
    const initial = new BoardMockBuilder().addEmptySection({ id: "home" }).addLayout().build();
    const existing = addContainerCallback("home")(initial);
    const added = addContainerCallback("home")(existing);
    expect(hasLayoutChange(existing, added)).toBe(true);
    const undone = restoreLayout(added, existing);
    assert.isNotNull(undone);
    expect(undone).toEqual(existing);
    expect(restoreLayout(undone, added)).toEqual(added);
  });

  it("restores widget placement without reverting edits to its options", () => {
    const moved = {
      ...board,
      items: board.items.map((item) => ({
        ...item,
        layouts: item.layouts.map((layout) => ({ ...layout, xOffset: 2 })),
      })),
    };
    const edited = { ...moved, items: moved.items.map((item) => ({ ...item, options: { appId: "new" } })) };
    expect(hasLayoutChange(board, moved)).toBe(true);
    expect(hasLayoutChange(moved, edited)).toBe(false);
    const undone = restoreLayout(edited, board);
    expect(undone?.items[0]?.layouts).toEqual(board.items[0]?.layouts);
    expect(undone?.items[0]?.options).toEqual({ appId: "new" });
  });

  it("undoes the first card addition and redoes it with the original widget assignment", () => {
    expect(hasLayoutChange(board, withCards)).toBe(true);
    const undone = restoreLayout(withCards, board);
    assert.isNotNull(undone);
    expect(getContainerDeck(undone, "container")).toBeNull();
    expect(undone).toEqual(board);
    const redone = restoreLayout(undone, withCards);
    expect(redone).toEqual(withCards);
  });

  it("restores card order without rolling back a later rename", () => {
    const moved = updateContainerDeck(withCards, "container", { type: "reorder", cardId: "second", toIndex: 0 });
    const renamed = updateContainerDeck(moved, "container", { type: "rename", cardId: "second", title: "New" });
    expect(hasLayoutChange(withCards, moved)).toBe(true);
    expect(hasLayoutChange(moved, renamed)).toBe(false);
    const undone = restoreLayout(renamed, withCards);
    assert.isNotNull(undone);
    expect(getContainerDeck(undone, "container")?.cards.map(({ title }) => title)).toEqual(["First", "New"]);
    expect(restoreLayout(undone, renamed)).toEqual(renamed);
  });

  it("undoes a later card addition without removing the earlier cards", () => {
    const added = updateContainerDeck(withCards, "container", { type: "add", card: { id: "third", title: "Third" } });
    expect(hasLayoutChange(withCards, added)).toBe(true);
    expect(restoreLayout(added, withCards)).toEqual(withCards);
    expect(restoreLayout(withCards, added)).toEqual(added);
  });

  it("invalidates old destinations when a card is deleted", () => {
    const removed = updateContainerDeck(withCards, "container", { type: "remove", cardId: "second" });
    expect(lostLayoutDestination(withCards, removed)).toBe(true);
  });

  it("rejects the whole step if a disabled card would overflow", () => {
    expect(restoreLayout(fullCard("new"), fullCard("old"))).toBeNull();
  });
});
