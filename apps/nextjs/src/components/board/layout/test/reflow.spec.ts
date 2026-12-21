import { describe, expect, test } from "vitest";

import {
  doGridPlacementsOverlap,
  getCollapsedDisplayLayout,
  getSavedRowForCollapsedDisplayRow,
  placeGridItem,
  reflowVerticalLayout,
  sortGridPlacementsForReadingOrder,
} from "../index";
import type { GridPlacement } from "../index";

describe("dashboard layout reflow", () => {
  test("compacts each horizontal lane and removes collisions", () => {
    const result = reflowVerticalLayout(
      [
        { id: "a", x: 0, y: 0, w: 1, h: 1 },
        { id: "b", x: 0, y: 3, w: 1, h: 1 },
        { id: "c", x: 1, y: 3, w: 1, h: 1 },
      ],
      { columnCount: 2 },
    );

    expect(result).toEqual([
      { id: "a", x: 0, y: 0, w: 1, h: 1 },
      { id: "b", x: 0, y: 1, w: 1, h: 1 },
      { id: "c", x: 1, y: 0, w: 1, h: 1 },
    ]);
    expect(hasOverlap(result)).toBe(false);
  });

  test("shrinks a collapsed inline container without compacting unrelated columns", () => {
    const result = getCollapsedDisplayLayout(
      [
        { id: "section", x: 0, y: 0, w: 2, h: 3 },
        { id: "below", x: 0, y: 3, w: 2, h: 1 },
        { id: "other-lane", x: 2, y: 4, w: 1, h: 1 },
      ],
      {
        columnCount: 3,
        collapsedItemIds: new Set(["section"]),
      },
    );

    expect(result).toEqual([
      { id: "section", x: 0, y: 0, w: 2, h: 0.5 },
      { id: "below", x: 0, y: 0.5, w: 2, h: 1 },
      { id: "other-lane", x: 2, y: 4, w: 1, h: 1 },
    ]);
  });

  test("fully closes the gap below a container hidden at zero rows", () => {
    const result = getCollapsedDisplayLayout(
      [
        { id: "section", x: 0, y: 0, w: 2, h: 3 },
        { id: "below", x: 0, y: 3, w: 2, h: 1 },
      ],
      {
        columnCount: 2,
        collapsedItemIds: new Set(["section"]),
        collapsedRowCountById: new Map([["section", 0]]),
      },
    );

    expect(result).toEqual([
      { id: "section", x: 0, y: 0, w: 2, h: 0 },
      { id: "below", x: 0, y: 0, w: 2, h: 1 },
    ]);
  });

  test("preserves intentional gaps below a collapsed container", () => {
    const result = getCollapsedDisplayLayout(
      [
        { id: "section", x: 0, y: 1, w: 2, h: 3 },
        { id: "below", x: 0, y: 6, w: 2, h: 1 },
        { id: "above", x: 0, y: 0, w: 2, h: 1 },
      ],
      { columnCount: 2, collapsedItemIds: new Set(["section"]) },
    );

    expect(result).toEqual([
      { id: "section", x: 0, y: 1, w: 2, h: 0.5 },
      { id: "below", x: 0, y: 3.5, w: 2, h: 1 },
      { id: "above", x: 0, y: 0, w: 2, h: 1 },
    ]);
  });

  test("preserves collapsed order and spacing when a container outgrows its saved height", () => {
    const placements = [
      { id: "weather", x: 0, y: 0, w: 3, h: 4 },
      { id: "ac", x: 0, y: 4, w: 3, h: 4 },
      // Cats is saved at h2; SectionGrid uses h3 to fit its three-row widget.
      { id: "cats", x: 0, y: 8, w: 3, h: 3 },
      { id: "new-media", x: 0, y: 10, w: 3, h: 6 },
      { id: "stats", x: 0, y: 16, w: 3, h: 10 },
      { id: "web", x: 0, y: 26, w: 3, h: 4 },
      { id: "alpha-ess", x: 0, y: 30, w: 3, h: 3 },
      { id: "nas", x: 0, y: 33, w: 3, h: 4 },
    ];
    const result = sortGridPlacementsForReadingOrder(
      getCollapsedDisplayLayout(placements, {
        columnCount: 3,
        collapsedItemIds: new Set(placements.map((placement) => placement.id)),
      }),
    );

    expect(result.map((placement) => placement.id)).toEqual(placements.map((placement) => placement.id));
    expect(result.map((placement) => placement.y)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(hasOverlap(result)).toBe(false);
  });

  test("does not double-count side-by-side collapsed space", () => {
    const result = getCollapsedDisplayLayout(
      [
        { id: "left", x: 0, y: 0, w: 1, h: 3 },
        { id: "right", x: 1, y: 0, w: 1, h: 3 },
        { id: "below", x: 0, y: 3, w: 2, h: 1 },
      ],
      { columnCount: 2, collapsedItemIds: new Set(["left", "right"]) },
    );

    expect(result).toEqual([
      { id: "left", x: 0, y: 0, w: 1, h: 0.5 },
      { id: "right", x: 1, y: 0, w: 1, h: 0.5 },
      { id: "below", x: 0, y: 0.5, w: 2, h: 1 },
    ]);
  });

  test("maps a displayed row back to the saved row below a collapsed container", () => {
    const placements = [
      { id: "section", type: "section", x: 0, y: 2, w: 2, h: 3 },
      { id: "below", type: "item", x: 0, y: 6, w: 2, h: 1 },
    ];
    const options = { columnCount: 3, collapsedItemIds: new Set(["section"]) };
    const moved = { id: "moved", type: "item", x: 0, y: 0, w: 1, h: 1 };

    expect(getCollapsedDisplayLayout(placements, options)[1]).toMatchObject({ id: "below", y: 3.5 });
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 1)).toBe(1);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 2.5)).toBe(5);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 3.5)).toBe(6);
  });

  test("lands below a collapsed container when the pointer is over its hidden rows", () => {
    const placements = [{ id: "section", type: "section", x: 0, y: 2, w: 2, h: 3 }];
    const options = { columnCount: 3, collapsedItemIds: new Set(["section"]) };
    const moved = { id: "moved", type: "item", x: 1, y: 0, w: 1, h: 1 };

    // The container keeps its row, so every row it covers resolves to the row below it.
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 2)).toBe(5);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 2.4)).toBe(5);
    // Halfway between the row above the container and the row below it: the tie goes down.
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 1.75)).toBe(5);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 1.7)).toBe(1);
  });

  test("only undoes collapsed space in the columns the moved item covers", () => {
    const placements = [
      { id: "upper", type: "section", x: 0, y: 1, w: 2, h: 3 },
      { id: "lower", type: "section", x: 0, y: 4, w: 2, h: 3 },
      { id: "moved", type: "section", x: 0, y: 7, w: 2, h: 4 },
    ];
    const options = {
      columnCount: 4,
      collapsedItemIds: new Set(["upper", "lower", "moved"]),
      collapsedRowCountById: new Map([
        ["upper", 0.25],
        ["lower", 0.25],
      ]),
    };
    const moved = { id: "moved", type: "section", x: 1, y: 7, w: 1, h: 4 };

    // Each container hides 2.75 rows above saved row 7; the moved item never shifts itself.
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 1.5)).toBe(7);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, { ...moved, x: 2, w: 2 }, 1.5)).toBe(2);
  });

  test("counts an expanded neighbour that keeps the moved item from compacting", () => {
    const placements = [
      { id: "collapsed", type: "section", x: 0, y: 0, w: 1, h: 4 },
      { id: "expanded", type: "section", x: 1, y: 0, w: 1, h: 4 },
    ];
    const options = { columnCount: 2, collapsedItemIds: new Set(["collapsed"]) };
    const moved = { id: "moved", type: "item", x: 0, y: 9, w: 2, h: 1 };

    // Saved rows 4 to 7 are all displayed at row 4, right below the expanded neighbour: the first one is kept.
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 4)).toBe(4);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 4.6)).toBe(8);
  });

  test("keeps the requested row when the moved item pushes another item down", () => {
    const placements = [
      { id: "section", type: "section", x: 0, y: 0, w: 2, h: 3 },
      { id: "clock", type: "item", x: 0, y: 3, w: 2, h: 1 },
    ];
    const options = { columnCount: 2, collapsedItemIds: new Set(["section"]) };
    const moved = { id: "moved", type: "item", x: 0, y: 8, w: 1, h: 1 };

    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 0.5)).toBe(3);
    expect(getSavedRowForCollapsedDisplayRow(placements, options, moved, 1.5)).toBe(4);
  });

  test("pins a moved or expanded item and pushes collisions out of the way", () => {
    const result = placeGridItem(
      [
        { id: "section", x: 0, y: 0, w: 2, h: 1 },
        { id: "neighbor", x: 0, y: 1, w: 2, h: 1 },
        { id: "side", x: 2, y: 2, w: 1, h: 1 },
      ],
      { id: "section", x: 0, y: 0, w: 2, h: 3 },
      3,
    );

    expect(result).toEqual([
      { id: "section", x: 0, y: 0, w: 2, h: 3 },
      { id: "neighbor", x: 0, y: 3, w: 2, h: 1 },
      { id: "side", x: 2, y: 0, w: 1, h: 1 },
    ]);
    expect(hasOverlap(result)).toBe(false);
  });

  test("is deterministic regardless of input array order", () => {
    const first = [
      { id: "b", x: 0, y: 2, w: 1, h: 1 },
      { id: "a", x: 0, y: 2, w: 1, h: 1 },
      { id: "c", x: 1, y: 8, w: 1, h: 1 },
    ];
    const second = first.toReversed();

    expect(byId(reflowVerticalLayout(first, { columnCount: 2 }))).toEqual(
      byId(reflowVerticalLayout(second, { columnCount: 2 })),
    );
  });

  test("provides row-major DOM order for the read-only renderer", () => {
    const items = [
      { id: "last", x: 0, y: 2, w: 1, h: 1 },
      { id: "right", x: 1, y: 0, w: 1, h: 1 },
      { id: "left", x: 0, y: 0, w: 1, h: 1 },
    ];

    expect(sortGridPlacementsForReadingOrder(items).map((item) => item.id)).toEqual(["left", "right", "last"]);
  });
});

const hasOverlap = (placements: readonly GridPlacement[]) =>
  placements.some((placement, index) =>
    placements.slice(index + 1).some((otherPlacement) => doGridPlacementsOverlap(placement, otherPlacement)),
  );

const byId = (placements: readonly GridPlacement[]) =>
  Object.fromEntries(placements.map((placement) => [placement.id, placement]));
