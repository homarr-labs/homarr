import { useCallback, useMemo } from "react";
import { Grid, Input, NumberInput, Select, Stack } from "@mantine/core";
import { z } from "zod/v4";

import { useCurrentLayout, useRequiredBoard } from "@homarr/boards/context";
import {
  getDeckCardOfEntry,
  getDeckCardTitle,
  getDestinationOptions,
  isContainerDeck,
  resolveDeckPlacement,
} from "@homarr/boards/deck";
import { getBoardTabForSection } from "@homarr/boards/tabs";
import { getBoardTabSections, getRootSectionLane } from "@homarr/definitions";
import { useZodForm } from "@homarr/form";
import { createModal, ModalFormFooter, modalSizeForm, useModalAction } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";

import type { Board, ContainerSectionItem, SectionItem } from "~/app/[locale]/boards/_types";
import { doGridPlacementsOverlap, getLayoutRowCount } from "../layout";
import { resolvePinnedGridCollisions } from "../sections/grid/dnd";
import type { RegisteredGridEditor } from "../sections/grid/grid-editor-registry";
import { useRegisteredGridEditors } from "../sections/grid/grid-editor-registry";
import { selectDeckCard } from "../sections/deck/deck-card-selection";
import { getSectionGridColumnCount, getSectionGridPlacements } from "../sections/grid/section-grid-placements";
import type { CommitSectionGridInput, SectionGridPlacement } from "../sections/grid/use-grid-layout-actions";
import { useGridLayoutActions } from "../sections/grid/use-grid-layout-actions";
import { getDeckRowLimit } from "./actions/assign-deck-card";
import { getCrossTabMoveSnapshots, getEntryMinimumSize, isSameOrDescendant } from "./actions/move-entry-across-tabs";

export type MovableEntry = Pick<
  SectionItem | ContainerSectionItem,
  "id" | "type" | "width" | "height" | "xOffset" | "yOffset"
> &
  Pick<SectionGridPlacement, "minW" | "minH">;

export interface OpenItemMoveModalInput {
  entry: MovableEntry;
  sourceSectionId: string;
}

interface InnerProps extends OpenItemMoveModalInput {
  board: Board;
  currentLayoutId: string;
  commitSectionGrids: (snapshots: readonly CommitSectionGridInput[]) => boolean;
  registeredGridEditors: ReadonlyMap<string, RegisteredGridEditor>;
}

interface MoveTarget {
  id: string;
  sectionId: string;
  cardId?: string;
  label: string;
  columnCount: number;
  maxRowCount: number | null;
}

interface MoveTargetLabels {
  canvas: string;
  container: string;
  leftRail: string;
  rightRail: string;
  numbered: (name: string, index: number) => string;
  deckCard: (container: string, cardIndex: number, cardTitle: string) => string;
  located: (name: string, location: string, index: number) => string;
}

type MoveTargetCandidate = Omit<MoveTarget, "label"> & {
  name: string;
  location?: string;
};

export const ItemMoveModal = createModal<InnerProps>(({ actions, innerProps }) => {
  const tLandmark = useI18n("board.landmark");
  const tContainer = useI18n("section.container");
  const tMoveResize = useI18n("item.moveResize");
  const tDeck = useI18n("section.container.deck");
  const { board, commitSectionGrids, currentLayoutId, entry, registeredGridEditors, sourceSectionId } = innerProps;
  const minimumSize = useMemo(
    () => getEntryMinimumSize(board, currentLayoutId, entry),
    [board, currentLayoutId, entry],
  );
  const targets = getMoveTargets(
    board,
    currentLayoutId,
    entry,
    {
      canvas: tLandmark("canvas"),
      container: tContainer("action.create"),
      leftRail: tLandmark("leftRail"),
      rightRail: tLandmark("rightRail"),
      numbered: (name, index) => tMoveResize("target.numbered", { name, index: String(index) }),
      deckCard: (container, cardIndex, cardTitle) =>
        tDeck("target", {
          container,
          card: getDeckCardTitle({ title: cardTitle }, cardIndex, (index) =>
            tDeck("cardTitle", { index: String(index + 1) }),
          ),
        }),
      located: (name, location, index) =>
        tMoveResize("target.located", {
          name,
          location,
          index: String(index),
        }),
    },
    registeredGridEditors,
  );
  const targetById = useMemo(() => new Map(targets.map((target) => [target.id, target])), [targets]);
  const sourceCardId = getDeckCardOfEntry(board, sourceSectionId, entry)?.id;
  const initialTarget =
    targets.find((target) => target.sectionId === sourceSectionId && target.cardId === sourceCardId) ?? targets[0];

  if (!initialTarget) {
    throw new Error("No valid dashboard section is available for this item");
  }

  const form = useZodForm(
    z.object({
      sectionId: z.string().min(1),
      xOffset: z.number().int().min(0).max(32767),
      yOffset: z.number().int().min(0).max(32767),
      width: z.number().int().min(1).max(32767),
      height: z.number().int().min(1).max(32767),
    }),
    {
      initialValues: {
        sectionId: initialTarget.id,
        xOffset: entry.xOffset,
        yOffset: entry.yOffset,
        width: entry.width,
        height: entry.height,
      },
    },
  );
  const selectedTarget = targetById.get(form.values.sectionId) ?? initialTarget;

  const handleSubmit = useCallback(
    (values: { sectionId: string; xOffset: number; yOffset: number; width: number; height: number }) => {
      const target = targetById.get(values.sectionId);
      if (!target) return;

      const width = Math.max(minimumSize.width, Math.min(values.width, target.columnCount));
      const height = Math.max(minimumSize.height, values.height);
      const nextPlacement: SectionGridPlacement = {
        id: entry.id,
        type: entry.type,
        x: Math.min(values.xOffset, target.columnCount - width),
        y: values.yOffset,
        w: width,
        h: height,
      };
      const targetPlacements = getMovePlacements(
        board,
        currentLayoutId,
        registeredGridEditors,
        target.sectionId,
        target.cardId,
      ).filter((placement) => placement.id !== entry.id);
      const isSameGrid = target.sectionId === sourceSectionId && target.cardId === sourceCardId;
      const isResizeOnly =
        isSameGrid &&
        values.xOffset === entry.xOffset &&
        values.yOffset === entry.yOffset &&
        (values.width !== entry.width || values.height !== entry.height);
      const overlappingContainers = targetPlacements.filter(
        (placement) => placement.type === "section" && doGridPlacementsOverlap(nextPlacement, placement),
      );
      if (isResizeOnly && overlappingContainers.length > 0) {
        const widthCausesOverlap = overlappingContainers.some(
          (placement) => placement.x >= entry.xOffset + entry.width || placement.x + placement.w <= entry.xOffset,
        );
        const heightCausesOverlap = overlappingContainers.some(
          (placement) => placement.y >= entry.yOffset + entry.height || placement.y + placement.h <= entry.yOffset,
        );
        if (widthCausesOverlap) form.setFieldError("width", tMoveResize("sizeOverlap"));
        if (heightCausesOverlap) form.setFieldError("height", tMoveResize("sizeOverlap"));
        if (!widthCausesOverlap && !heightCausesOverlap) form.setFieldError("size", tMoveResize("sizeOverlap"));
        return;
      }

      const resolvedTarget = resolvePinnedGridCollisions(
        [...targetPlacements, nextPlacement],
        nextPlacement,
        target.columnCount,
      );
      if (target.maxRowCount !== null && getLayoutRowCount(resolvedTarget) > target.maxRowCount) {
        form.setFieldError("height", tMoveResize("keyboard.boundary"));
        return;
      }

      const targetSnapshot = {
        layoutId: currentLayoutId,
        sectionId: target.sectionId,
        cardId: target.cardId,
        placements: resolvedTarget,
      };
      const snapshots = isSameGrid
        ? [targetSnapshot]
        : [
            {
              layoutId: currentLayoutId,
              sectionId: sourceSectionId,
              cardId: sourceCardId,
              placements: getMovePlacements(
                board,
                currentLayoutId,
                registeredGridEditors,
                sourceSectionId,
                sourceCardId,
              ).filter((placement) => placement.id !== entry.id),
            },
            targetSnapshot,
          ];

      const crossTabSnapshots = getCrossTabMoveSnapshots({
        board,
        currentLayoutId,
        entry,
        sourceSectionId,
        targetSectionId: target.sectionId,
        targetCardId: target.cardId,
      });
      if (!crossTabSnapshots) {
        form.setFieldError("sectionId", tMoveResize("keyboard.boundary"));
        return;
      }

      const isUnchanged =
        isSameGrid &&
        nextPlacement.x === entry.xOffset &&
        nextPlacement.y === entry.yOffset &&
        nextPlacement.w === entry.width &&
        nextPlacement.h === entry.height;
      const committed = commitSectionGrids([...snapshots, ...crossTabSnapshots]);
      if (!committed && !isUnchanged && (target.cardId !== undefined || sourceCardId !== undefined)) {
        form.setFieldError("sectionId", tMoveResize("rejected"));
        return;
      }
      actions.closeModal();
      if (target.cardId) selectDeckCard(target.sectionId, target.cardId);
      focusMovedEntry(entry.id, target.sectionId);
    },
    [
      actions,
      board,
      commitSectionGrids,
      currentLayoutId,
      entry,
      form,
      minimumSize,
      registeredGridEditors,
      sourceCardId,
      sourceSectionId,
      targetById,
      tMoveResize,
    ],
  );

  return (
    <form onSubmit={form.onSubmit(handleSubmit, console.error)}>
      <Stack>
        <Select
          data={targets.map((target) => ({ value: target.id, label: target.label }))}
          label={tMoveResize("field.section.label")}
          data-autofocus
          allowDeselect={false}
          searchable
          {...form.getInputProps("sectionId")}
        />
        <Grid>
          <Grid.Col span={{ base: 12, md: 6 }}>
            <NumberInput
              label={tMoveResize("field.xOffset.label")}
              min={0}
              max={selectedTarget.columnCount - 1}
              {...form.getInputProps("xOffset")}
            />
          </Grid.Col>

          <Grid.Col span={{ base: 12, md: 6 }}>
            <NumberInput
              label={tMoveResize("field.yOffset.label")}
              min={0}
              max={selectedTarget.maxRowCount === null ? undefined : selectedTarget.maxRowCount - 1}
              {...form.getInputProps("yOffset")}
            />
          </Grid.Col>

          <Grid.Col span={{ base: 12, md: 6 }}>
            <NumberInput
              label={tMoveResize("field.width.label")}
              min={minimumSize.width}
              max={selectedTarget.columnCount - Math.min(form.values.xOffset, selectedTarget.columnCount - 1)}
              {...form.getInputProps("width")}
            />
          </Grid.Col>

          <Grid.Col span={{ base: 12, md: 6 }}>
            <NumberInput
              label={tMoveResize("field.height.label")}
              min={minimumSize.height}
              max={
                selectedTarget.maxRowCount === null
                  ? undefined
                  : selectedTarget.maxRowCount - Math.min(form.values.yOffset, selectedTarget.maxRowCount - 1)
              }
              {...form.getInputProps("height")}
            />
          </Grid.Col>
        </Grid>
        {form.errors.size && <Input.Error role="alert">{form.errors.size}</Input.Error>}
        <ModalFormFooter onCancel={actions.closeModal} />
      </Stack>
    </form>
  );
}).withOptions({
  defaultTitle(t) {
    return t("item.moveResize.title");
  },
  size: modalSizeForm,
});

export const useOpenItemMoveModal = () => {
  const board = useRequiredBoard();
  const currentLayoutId = useCurrentLayout();
  const registeredGridEditors = useRegisteredGridEditors();
  const { commitSectionGrids } = useGridLayoutActions();
  const { openModal } = useModalAction(ItemMoveModal);

  return useCallback(
    (input: OpenItemMoveModalInput) => {
      const placement = registeredGridEditors
        .get(input.sourceSectionId)
        ?.transactionPlacements.find((candidate) => candidate.id === input.entry.id);
      openModal({
        ...input,
        entry: { ...input.entry, minW: placement?.minW, minH: placement?.minH },
        board,
        currentLayoutId,
        commitSectionGrids,
        registeredGridEditors,
      });
    },
    [board, commitSectionGrids, currentLayoutId, openModal, registeredGridEditors],
  );
};

export const getMoveTargets = (
  board: Board,
  layoutId: string,
  entry: MovableEntry,
  labels: MoveTargetLabels,
  registeredGridEditors?: ReadonlyMap<string, RegisteredGridEditor>,
): MoveTarget[] => {
  const minimum = getEntryMinimumSize(board, layoutId, entry);

  const candidates = board.sections.flatMap((section): MoveTargetCandidate[] => {
    if (
      getBoardTabSections(board.sections).length > 1 &&
      registeredGridEditors &&
      !registeredGridEditors.has(section.id) &&
      !getBoardTabForSection(board, layoutId, section.id)
    )
      return [];
    if (section.kind === "empty") {
      const columnCount = getSectionColumnCount(board, layoutId, section.id);
      const lane = getRootSectionLane(section.xOffset);
      if (columnCount === 0) return [];
      const registeredEditor = registeredGridEditors?.get(section.id);
      if (lane !== "main" && registeredGridEditors && !registeredEditor) return [];
      return minimum.width <= columnCount
        ? [
            {
              id: section.id,
              sectionId: section.id,
              name: lane === "left" ? labels.leftRail : lane === "right" ? labels.rightRail : labels.canvas,
              columnCount,
              maxRowCount: registeredEditor?.placementMaxRowCount ?? getSectionMaxRowCount(board, layoutId, section.id),
            },
          ]
        : [];
    }

    const layout = section.layouts.find((candidate) => candidate.layoutId === layoutId);
    if (!layout) return [];
    const maxRowCount = isContainerDeck(section)
      ? getDeckRowLimit(section, layout)
      : (registeredGridEditors?.get(section.id)?.placementMaxRowCount ?? layout.height);
    if (
      (entry.type === "section" && isSameOrDescendant(board, layoutId, section.id, entry.id)) ||
      minimum.width > layout.width ||
      minimum.height > maxRowCount
    ) {
      return [];
    }

    const name = section.options.title || labels.container;
    return getDestinationOptions(board, section.id).flatMap(({ key, destination, card, cardIndex }) => {
      if (resolveDeckPlacement(board, destination, entry).status === "rejected") return [];
      return [
        {
          id: key,
          sectionId: section.id,
          cardId: destination.cardId,
          name: card ? labels.deckCard(name, cardIndex, card.title) : name,
          columnCount: layout.width,
          maxRowCount,
        },
      ];
    });
  });

  return candidates.map(({ name, location, ...target }, index) => ({
    ...target,
    label: location ? labels.located(name, location, index + 1) : labels.numbered(name, index + 1),
  }));
};

const getMovePlacements = (
  board: Board,
  layoutId: string,
  registeredGridEditors: ReadonlyMap<string, RegisteredGridEditor>,
  sectionId: string,
  cardId: string | undefined,
): SectionGridPlacement[] => {
  const registered = registeredGridEditors.get(sectionId);
  if (registered && registered.cardId === cardId) return [...registered.transactionPlacements];
  return getSectionGridPlacements(board, layoutId, sectionId, cardId);
};

const getSectionColumnCount = (board: Board, layoutId: string, sectionId: string) => {
  const layout = board.layouts.find((candidate) => candidate.id === layoutId);
  if (!layout) throw new Error(`Layout "${layoutId}" was not found`);
  const section = board.sections.find((candidate) => candidate.id === sectionId);
  if (!section) throw new Error(`Section "${sectionId}" was not found`);

  const columnCount = getSectionGridColumnCount(board, layoutId, sectionId);
  if (columnCount === null) throw new Error(`Section "${sectionId}" has no current layout`);
  return columnCount;
};

const getSectionMaxRowCount = (board: Board, layoutId: string, sectionId: string) => {
  const section = board.sections.find((candidate) => candidate.id === sectionId);
  if (!section) return null;
  if (section.kind === "container") {
    return section.layouts.find((candidate) => candidate.layoutId === layoutId)?.height ?? null;
  }
  return null;
};

const focusMovedEntry = (entryId: string, sectionId: string) => {
  let attempts = 0;
  const tryFocus = () => {
    const section = Array.from(document.querySelectorAll<HTMLElement>("[data-grid-section-id]")).find(
      (candidate) => candidate.dataset.gridSectionId === sectionId,
    );
    const entry = Array.from(section?.querySelectorAll<HTMLElement>(":scope > [data-grid-item-id]") ?? []).find(
      (candidate) => candidate.dataset.gridItemId === entryId,
    );
    if (entry?.hasAttribute("data-editor-grid-entry")) {
      entry.focus();
      return;
    }

    attempts += 1;
    if (attempts < 10) {
      requestAnimationFrame(tryFocus);
      return;
    }
    section?.closest<HTMLElement>("[data-board-container-deck]")?.focus();
  };

  requestAnimationFrame(tryFocus);
};
