"use client";

import {
  ActionBar,
  Avatar,
  Button,
  Group,
  HoverCard,
  Menu,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { IconCheck, IconClipboard, IconCopy, IconFolderShare, IconFolderSymlink, IconTrash } from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import { useCurrentLayout, useRequiredBoard } from "@homarr/boards/context";
import { useEditMode } from "@homarr/boards/edit-mode";
import type { ItemDestination } from "@homarr/boards/deck";
import { getDestinationOptions } from "@homarr/boards/deck";
import { getBoardTabForSection, useBoardTabs } from "@homarr/boards/tabs";
import { getBoardLaneColumnCount, getRootSectionLane, getWidgetName } from "@homarr/definitions";
import { useIsModalOpen } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";
import { widgetCatalogIcons } from "@homarr/ui/widget-icons";

import { useDeckCardTitle } from "~/components/board/sections/deck/use-deck-card-title";
import { useRegisteredGridEditors } from "~/components/board/sections/grid/grid-editor-registry";
import { useBoardTabLabel } from "~/components/board/tabs/use-board-tab-label";
import { useBoardSelection } from "./board-selection-context";

const MAX_AVATARS_DISPLAYED = 5;

export const BoardSelectionToolbar = () => {
  const [isEditMode] = useEditMode();
  const isModalOpen = useIsModalOpen();
  const {
    selectedItemIds,
    clearSelection,
    copySelectedItems,
    pasteItems,
    removeSelectedItems,
    moveSelectedItemsToSection,
    moveSelectedItemsToTab,
  } = useBoardSelection();
  const { tabs, activeTab } = useBoardTabs();
  const getTabLabel = useBoardTabLabel();
  const board = useRequiredBoard();
  const registeredGridEditors = useRegisteredGridEditors();
  const currentLayoutId = useCurrentLayout();
  const currentLayout = board.layouts.find((layout) => layout.id === currentLayoutId);
  const t = useI18n();
  const getDeckCardTitle = useDeckCardTitle();
  const tSelection = useI18n("item.selection");

  const selectedItems = board.items.filter((item) => selectedItemIds.has(item.id));
  const hasAppWidgets = selectedItems.some((item) => item.kind === "app");
  const { data: selectableApps } = clientApi.app.selectable.useQuery(undefined, {
    enabled: hasAppWidgets,
  });

  if (!isEditMode || isModalOpen || selectedItemIds.size === 0) return null;

  const appMap = new Map((selectableApps ?? []).map((app) => [app.id, app]));

  // Sort items so apps appear first
  const sortedSelectedItems = selectedItems.toSorted((itemA, itemB) => {
    if (itemA.kind === "app" && itemB.kind !== "app") return -1;
    if (itemA.kind !== "app" && itemB.kind === "app") return 1;
    return 0;
  });

  const getItemDetails = (item: (typeof selectedItems)[number]) => {
    let displayName = item.advancedOptions.title?.trim();
    let iconUrl: string | undefined = undefined;
    const IconComponent = widgetCatalogIcons[item.kind] ?? IconCheck;

    if (item.kind === "app") {
      const appId = (item.options as { appId?: string })?.appId;
      const app = appId ? appMap.get(appId) : undefined;
      if (!displayName) {
        displayName = app?.name || getWidgetName("app", t);
      }
      if (app?.iconUrl) {
        iconUrl = app.iconUrl;
      }
    }

    if (!displayName) {
      displayName = getWidgetName(item.kind, t);
    }

    return { displayName, iconUrl, IconComponent, kind: item.kind };
  };

  const visibleItems = sortedSelectedItems.slice(0, MAX_AVATARS_DISPLAYED);
  const overflowCount = sortedSelectedItems.length - visibleItems.length;

  const mainCanvasSection = activeTab;
  const tabTargets = tabs.length > 1 ? tabs : [];

  const placementOptions: {
    value: string;
    label: string;
    maxRowCount: number | null | undefined;
    destination?: ItemDestination;
  }[] = [
    ...(mainCanvasSection
      ? [
          {
            value: mainCanvasSection.id,
            label: t("item.create.destination.mainCanvas"),
            maxRowCount: null,
          },
        ]
      : []),
    ...board.sections.flatMap((section) => {
      if (section.kind !== "empty") return [];
      const lane = getRootSectionLane(section.xOffset);
      if (lane === "main" || !currentLayout || getBoardLaneColumnCount(currentLayout, lane) === 0) return [];
      return [
        {
          value: section.id,
          label: t(`item.create.destination.${lane === "left" ? "leftRail" : "rightRail"}`),
          maxRowCount: registeredGridEditors.get(section.id)?.placementMaxRowCount,
        },
      ];
    }),
    ...board.sections
      .filter((section) => section.kind === "container")
      .filter(
        (section) => registeredGridEditors.has(section.id) || getBoardTabForSection(board, currentLayoutId, section.id),
      )
      .flatMap((section) => {
        const label = section.options.title.trim() || t("section.container.untitled");
        const maxRowCount = section.layouts.find((layout) => layout.layoutId === currentLayoutId)?.height;
        return getDestinationOptions(board, section.id).map(({ key, destination, card, cardIndex }) => ({
          value: key,
          label: card
            ? t("section.container.deck.target", { container: label, card: getDeckCardTitle(card, cardIndex) })
            : label,
          maxRowCount,
          destination: { ...destination, layoutId: currentLayoutId },
        }));
      }),
  ];

  return (
    <ActionBar
      opened
      onClose={clearSelection}
      withBorder
      shadow="xl"
      radius="xl"
      px={{ base: 8, xs: "sm" }}
      position={{ bottom: 28, left: 0, right: 0 }}
      zIndex={1000}
      aria-label={tSelection("summary", { count: sortedSelectedItems.length })}
      bg="light-dark(var(--mantine-color-body), var(--mantine-color-dark-7))"
      style={{
        width: "max-content",
        maxWidth: "calc(100vw - 1rem)",
        boxShadow: "0 12px 40px rgba(0, 0, 0, 0.28)",
        backdropFilter: "blur(14px)",
        border: "1px solid var(--mantine-color-default-border)",
      }}
      transitionProps={{
        transition: "slide-up",
        duration: 200,
        timingFunction: "cubic-bezier(0.4, 0, 0.2, 1)",
      }}
    >
      <Group gap="xs" justify="center" maw="100%">
        {/* Avatar Group with HoverCard Popover showing all items */}
        <HoverCard
          position="top"
          withArrow
          shadow="xl"
          radius="md"
          openDelay={100}
          closeDelay={200}
          events={{ touch: true }}
          withinPortal
        >
          <HoverCard.Target>
            <UnstyledButton
              display="inline-flex"
              aria-label={tSelection("summary", { count: sortedSelectedItems.length })}
              style={{ alignItems: "center", borderRadius: "var(--mantine-radius-xl)" }}
            >
              <Avatar.Group>
                {visibleItems.map((item) => {
                  const { displayName, iconUrl, IconComponent } = getItemDetails(item);
                  return (
                    <Avatar
                      key={item.id}
                      src={iconUrl}
                      radius="xl"
                      size={32}
                      color="primaryColor"
                      variant="light"
                      styles={{ image: { objectFit: "contain", padding: 2 } }}
                      alt={displayName}
                    >
                      {!iconUrl && <IconComponent size={16} />}
                    </Avatar>
                  );
                })}
                {overflowCount > 0 && (
                  <Avatar radius="xl" size={32} color="gray" variant="filled">
                    +{overflowCount}
                  </Avatar>
                )}
              </Avatar.Group>
            </UnstyledButton>
          </HoverCard.Target>

          <HoverCard.Dropdown p={6} style={{ width: 220 }}>
            <Stack gap={4}>
              <Text size="10px" fw={700} c="dimmed" tt="uppercase" px={4}>
                {tSelection("selected", { count: sortedSelectedItems.length })}
              </Text>

              <ScrollArea.Autosize mah={176} type="auto">
                <Stack gap={2}>
                  {sortedSelectedItems.map((item) => {
                    const { displayName, iconUrl, IconComponent } = getItemDetails(item);
                    return (
                      <Group key={item.id} gap={6} wrap="nowrap" px={4} py={2}>
                        <Avatar
                          src={iconUrl}
                          radius="sm"
                          size={22}
                          color="primaryColor"
                          variant="light"
                          styles={{ image: { objectFit: "contain", padding: 2 } }}
                          alt={displayName}
                        >
                          {!iconUrl && <IconComponent size={12} />}
                        </Avatar>
                        <Text size="xs" fw={500} truncate>
                          {displayName}
                        </Text>
                      </Group>
                    );
                  })}
                </Stack>
              </ScrollArea.Autosize>
            </Stack>
          </HoverCard.Dropdown>
        </HoverCard>

        <ActionBar.Divider visibleFrom="xs" />

        {/* Actions */}
        <Group gap="xs" justify="center" maw="100%">
          <Button
            size="xs"
            variant="light"
            color="blue"
            leftSection={<IconCopy size={15} />}
            onClick={() => void copySelectedItems()}
          >
            {t("common.action.copy")}
          </Button>

          <Tooltip label={tSelection("pasteShortcut")} withArrow withinPortal={false}>
            <Button
              size="xs"
              variant="light"
              color="blue"
              leftSection={<IconClipboard size={15} />}
              onClick={() => void pasteItems()}
            >
              {tSelection("paste")}
            </Button>
          </Tooltip>
        </Group>

        <Group gap="xs" justify="center" maw="100%">
          {(placementOptions.length > 1 || tabTargets.length > 0) && (
            <Menu position="top" withArrow shadow="md" withinPortal={false}>
              <Menu.Target>
                <Button size="xs" variant="light" color="primaryColor" leftSection={<IconFolderShare size={15} />}>
                  {tSelection("move")}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <ScrollArea.Autosize
                  mah="min(24rem, 60dvh)"
                  type="auto"
                  scrollbars="y"
                  offsetScrollbars="present"
                  overscrollBehavior="contain"
                >
                  <Menu.Label>{tSelection("moveTo")}</Menu.Label>
                  {placementOptions.map((opt) => (
                    <Menu.Item
                      key={opt.value}
                      disabled={opt.maxRowCount === undefined}
                      onClick={() =>
                        moveSelectedItemsToSection(opt.destination ?? { sectionId: opt.value }, opt.maxRowCount)
                      }
                    >
                      {opt.label}
                    </Menu.Item>
                  ))}
                  {tabTargets.length > 0 && (
                    <>
                      <Menu.Divider />
                      <Menu.Label>{tSelection("moveToTab")}</Menu.Label>
                      {tabTargets.map((tab, index) => (
                        <Menu.Item
                          key={tab.id}
                          leftSection={<IconFolderSymlink size={15} />}
                          rightSection={
                            <Text size="xs" c="dimmed">
                              {index + 1}
                            </Text>
                          }
                          onClick={() => moveSelectedItemsToTab(tab.id)}
                        >
                          {getTabLabel(tab)}
                        </Menu.Item>
                      ))}
                    </>
                  )}
                </ScrollArea.Autosize>
              </Menu.Dropdown>
            </Menu>
          )}

          <Button
            size="xs"
            variant="light"
            color="red"
            leftSection={<IconTrash size={15} />}
            onClick={removeSelectedItems}
          >
            {t("common.action.delete")}
          </Button>

          <Tooltip label={tSelection("clearShortcut")} withArrow withinPortal={false}>
            <ActionBar.CloseButton size="sm" variant="subtle" aria-label={tSelection("clear")} />
          </Tooltip>
        </Group>
      </Group>
    </ActionBar>
  );
};
