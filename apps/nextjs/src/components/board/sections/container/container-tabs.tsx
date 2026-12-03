import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActionIcon, getContrastColor, Tabs, Tooltip, useComputedColorScheme, useMantineTheme } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";

import { useRequiredBoard } from "@homarr/boards/context";
import { useUpdateBoard } from "@homarr/boards/updater";
import { createId } from "@homarr/common";
import { useI18n } from "@homarr/translation/client";
import type { SmartContainerState } from "@homarr/validation/smart-container";
import {
  getSmartContainerMemberIds,
  resolveSmartContainerMembership,
  smartContainerOptionsSchema,
  smartContainerStateItemLimit,
  smartContainerStateLimit,
} from "@homarr/validation/smart-container";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { getAddInPlaceState } from "../../in-place-editor/store";
import classes from "./container-tabs.module.css";

const emptyTabs: SmartContainerState[] = [];

export const useContainerTabs = (section: ContainerSectionItem) => {
  const board = useRequiredBoard();
  const { updateBoard } = useUpdateBoard();
  const t = useI18n("board.tabs");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusTabId, setFocusTabId] = useState<string | null>(null);
  const source = board.sections.find((candidate) => candidate.id === section.id);
  const smart = section.options.smart;
  const tabs = useMemo(() => {
    if (!source || !smart?.enabled) return emptyTabs;
    return resolveSmartContainerMembership(smart.states, getSmartContainerMemberIds(source, board.items));
  }, [board.items, smart, source]);
  const activeTab =
    tabs.find(({ id }) => id === selectedId) ?? tabs.find(({ id }) => id === smart?.fallbackStateId) ?? tabs[0];
  const hasOpenWidgetEditor = () => getAddInPlaceState().session !== null;
  const selectTab = (id: string | null) => {
    if (!hasOpenWidgetEditor()) setSelectedId(id);
  };
  const selectAndFocus = (id: string) => {
    setSelectedId(id);
    setFocusTabId(id);
  };
  const canAddTab = (smart?.states.length ?? 0) < smartContainerStateLimit;

  const addTab = () => {
    if (!canAddTab || hasOpenWidgetEditor()) return;
    const id = createId();
    const updated = updateBoard((previous) => ({
      ...previous,
      sections: previous.sections.map((candidate) => {
        if (candidate.id !== section.id || candidate.kind !== "container") return candidate;
        const existing = candidate.options.smart;
        const memberIds = getSmartContainerMemberIds(candidate, previous.items);
        let states = existing?.states ?? [];
        if (states.length === 0) {
          const ids = [...memberIds];
          const count = Math.max(1, Math.ceil(ids.length / smartContainerStateItemLimit));
          states = Array.from({ length: count }, (_, index) => ({
            id: createId(),
            title: t("untitled", { index: index + 1 }),
            enabled: true,
            priority: 50,
            itemIds: ids.slice(index * smartContainerStateItemLimit, (index + 1) * smartContainerStateItemLimit),
          }));
        }
        if (states.length >= smartContainerStateLimit) return candidate;

        let number = states.length + 1;
        let title = t("untitled", { index: number });
        while (states.some((state) => state.title === title)) {
          number += 1;
          title = t("untitled", { index: number });
        }
        const options = smartContainerOptionsSchema.parse({
          ...existing,
          enabled: true,
          mode: "manual",
          states: [...states, { id, title, itemIds: [] }],
        });
        return { ...candidate, options: { ...candidate.options, smart: options } };
      }),
    }));
    if (
      updated?.sections.some(
        (candidate) =>
          candidate.kind === "container" &&
          candidate.id === section.id &&
          candidate.options.smart?.states.some((state) => state.id === id),
      )
    ) {
      selectAndFocus(id);
    }
  };

  const renameTab = (id: string, title: string) => {
    updateBoard((previous) => ({
      ...previous,
      sections: previous.sections.map((candidate) => {
        if (candidate.id !== section.id || candidate.kind !== "container" || !candidate.options.smart) return candidate;
        const smartOptions = candidate.options.smart;
        const states = smartOptions.states.map((state) => {
          if (state.id !== id) return state;
          return { ...state, title };
        });
        return { ...candidate, options: { ...candidate.options, smart: { ...smartOptions, states } } };
      }),
    }));
  };

  const removeTab = (id: string) => {
    if (hasOpenWidgetEditor()) return;
    const index = tabs.findIndex((tab) => tab.id === id);
    const next = tabs[index - 1] ?? tabs[index + 1];
    if (!next) return;
    const updated = updateBoard((previous) => ({
      ...previous,
      sections: previous.sections.map((candidate) => {
        if (candidate.id !== section.id || candidate.kind !== "container" || !candidate.options.smart) return candidate;
        const smartOptions = candidate.options.smart;
        const currentTabs = resolveSmartContainerMembership(
          smartOptions.states,
          getSmartContainerMemberIds(candidate, previous.items),
        );
        const current = currentTabs.find((tab) => tab.id === id);
        if (!current || current.itemIds.length > 0 || currentTabs.length <= 1) return candidate;
        let states = currentTabs.filter((tab) => tab.id !== id);
        if (!states.some((tab) => tab.enabled)) {
          states = states.map((tab) => ({ ...tab, enabled: tab.id === next.id }));
        }
        return {
          ...candidate,
          options: {
            ...candidate.options,
            smart: {
              ...smartOptions,
              states,
              fallbackStateId: smartOptions.fallbackStateId === id ? undefined : smartOptions.fallbackStateId,
            },
          },
        };
      }),
    }));
    if (
      updated?.sections.some(
        (candidate) =>
          candidate.kind === "container" &&
          candidate.id === section.id &&
          !candidate.options.smart?.states.some((state) => state.id === id),
      )
    ) {
      selectAndFocus(next.id);
    }
  };

  return { tabs, activeTab, selectTab, addTab, canAddTab, focusTabId, renameTab, removeTab };
};

export const ContainerTabList = ({
  label,
  tabs,
  activeTab,
  focusTabId,
}: {
  label: string;
  tabs: SmartContainerState[];
  activeTab: SmartContainerState;
  focusTabId: string | null;
}) => {
  const t = useI18n();
  const theme = useMantineTheme();
  const colorScheme = useComputedColorScheme("light", { getInitialValueInEffect: true });
  const activeColor = getContrastColor({
    color: theme.primaryColor,
    colorScheme,
    theme: { ...theme, luminanceThreshold: 0.179 },
    autoContrast: true,
  });
  const listRef = useRef<HTMLDivElement>(null);
  const lastFocusedTab = useRef<string | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const selected = list?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!list || !selected) return;
    if (focusTabId === activeTab.id && lastFocusedTab.current !== focusTabId) {
      selected.focus({ preventScroll: true });
      lastFocusedTab.current = focusTabId;
    }
    const bounds = list.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    const scale = bounds.width / list.offsetWidth || 1;
    if (tab.left < bounds.left) list.scrollLeft += (tab.left - bounds.left) / scale;
    else if (tab.right > bounds.right) list.scrollLeft += (tab.right - bounds.right) / scale;
  }, [activeTab.id, activeTab.title, focusTabId]);

  return (
    <Tabs.List
      ref={listRef}
      flex={1}
      className={classes.list}
      aria-label={t("section.container.tabs.label", { name: label })}
    >
      {tabs.map((tab, index) => {
        const title = tab.title || t("board.tabs.untitled", { index: index + 1 });
        return (
          <Tabs.Tab
            key={tab.id}
            value={tab.id}
            className={classes.tab}
            title={title}
            c={tab.id === activeTab.id ? activeColor : undefined}
            px={8}
            py={6}
          >
            {title}
          </Tabs.Tab>
        );
      })}
    </Tabs.List>
  );
};

export const AddContainerTabButton = ({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled: boolean;
}) => {
  const t = useI18n("section.container.tabs");
  return (
    <Tooltip label={t("add")} withArrow>
      <ActionIcon
        variant="default"
        radius="sm"
        className={classes.control}
        aria-label={t("addTo", { name: label })}
        onClick={onClick}
        disabled={disabled}
      >
        <IconPlus size={16} aria-hidden="true" />
      </ActionIcon>
    </Tooltip>
  );
};
