"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ActionIcon, Box, Group, Modal, Stack, Text, VisuallyHidden } from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconMinus,
  IconPlus,
  IconSettings,
  IconSettingsExclamation,
} from "@tabler/icons-react";

import { useI18n } from "@homarr/translation/client";
import { zoomCompensatedSize } from "@homarr/ui";

import classes from "./column-settings.module.css";

interface Column {
  accessor: string;
  label: string;
  width: number;
}

interface Props {
  columns: Column[];
  unavailableSources?: readonly string[];
  filter?: ReactNode;
  onOrderChange: (order: string[]) => void;
  onWidthChange: (accessor: string, width: number) => void;
}

export function ColumnSettings({ columns, unavailableSources, filter, onOrderChange, onWidthChange }: Props) {
  const t = useI18n("widget.beszelSystemTable.columnSettings");
  const tHealth = useI18n("widget.healthMonitoring.rework");
  const tCommon = useI18n("common");
  const [opened, setOpened] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const movedControl = useRef<{ accessor: string; direction: -1 | 1 }>(null);
  let sourceWarning: string | undefined;
  if (unavailableSources?.length) sourceWarning = `${tCommon("error")} · ${unavailableSources.join(", ")}`;
  const SettingsIcon = sourceWarning ? IconSettingsExclamation : IconSettings;
  let description = sourceWarning;
  if (filter) description = [tHealth("filterSystems"), sourceWarning].filter(Boolean).join(" · ");

  useLayoutEffect(() => {
    const control = movedControl.current;
    if (!control) return;
    listRef.current
      ?.querySelector<HTMLButtonElement>(`[data-column-control="${control.accessor}:${control.direction}"]`)
      ?.focus();
    movedControl.current = null;
  }, [columns]);

  function move(index: number, direction: -1 | 1) {
    const column = columns[index];
    const target = index + direction;
    if (!column || target < 0 || target >= columns.length) return;
    const order = columns.map((entry) => entry.accessor);
    order.splice(index, 1);
    order.splice(target, 0, column.accessor);
    movedControl.current = { accessor: column.accessor, direction };
    onOrderChange(order);
    setAnnouncement(t("moved", { column: column.label, position: target + 1, total: columns.length }));
  }

  function resize(column: Column, direction: -1 | 1) {
    if ((direction === -1 && column.width <= 60) || (direction === 1 && column.width >= 600)) return;
    const width = direction === 1 ? Math.min(600, column.width + 20) : Math.max(60, column.width - 20);
    onWidthChange(column.accessor, width);
    setAnnouncement(t("resized", { column: column.label, width: Math.round(width) }));
  }

  return (
    <>
      <ActionIcon
        className={classes.trigger}
        variant="subtle"
        color={sourceWarning ? "orange" : "gray"}
        aria-label={t("open")}
        aria-description={description}
        aria-haspopup="dialog"
        title={[t("open"), description].filter(Boolean).join(" · ")}
        onClick={(event) => {
          event.stopPropagation();
          setOpened(true);
        }}
      >
        <SettingsIcon style={zoomCompensatedSize(16)} aria-hidden />
      </ActionIcon>
      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title={t("open")}
        closeButtonProps={{ "aria-label": tCommon("action.close"), size: 44 }}
        attributes={{ header: { role: "presentation" } }}
        centered
      >
        <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
        {sourceWarning && (
          <Text size="sm" mb="sm" style={{ overflowWrap: "anywhere" }}>
            {sourceWarning}
          </Text>
        )}
        {filter && <Box mb="sm">{filter}</Box>}
        <Box ref={listRef}>
          <Stack component="ol" pl="md" m={0} gap="sm">
            {columns.map((column, index) => (
              <Box component="li" key={column.accessor}>
                <Stack gap={0}>
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600} size="sm" truncate>
                      {column.label}
                    </Text>
                    <Text size="xs">{t("position", { position: index + 1, total: columns.length })}</Text>
                  </Group>
                  <Group gap={0} wrap="nowrap">
                    <ActionIcon
                      className={classes.control}
                      variant="subtle"
                      color="gray"
                      size={44}
                      aria-label={t("moveEarlier", { column: column.label })}
                      aria-disabled={index === 0}
                      data-column-control={`${column.accessor}:-1`}
                      onClick={() => move(index, -1)}
                    >
                      <IconArrowUp size={18} aria-hidden />
                    </ActionIcon>
                    <ActionIcon
                      className={classes.control}
                      variant="subtle"
                      color="gray"
                      size={44}
                      aria-label={t("moveLater", { column: column.label })}
                      aria-disabled={index === columns.length - 1}
                      data-column-control={`${column.accessor}:1`}
                      onClick={() => move(index, 1)}
                    >
                      <IconArrowDown size={18} aria-hidden />
                    </ActionIcon>
                    <ActionIcon
                      className={classes.control}
                      variant="subtle"
                      color="gray"
                      size={44}
                      aria-label={t("narrower", { column: column.label })}
                      aria-disabled={column.width <= 60}
                      onClick={() => resize(column, -1)}
                    >
                      <IconMinus size={18} aria-hidden />
                    </ActionIcon>
                    <Text size="xs" ta="center" w={58}>
                      {t("width", { width: Math.round(column.width) })}
                    </Text>
                    <ActionIcon
                      className={classes.control}
                      variant="subtle"
                      color="gray"
                      size={44}
                      aria-label={t("wider", { column: column.label })}
                      aria-disabled={column.width >= 600}
                      onClick={() => resize(column, 1)}
                    >
                      <IconPlus size={18} aria-hidden />
                    </ActionIcon>
                  </Group>
                </Stack>
              </Box>
            ))}
          </Stack>
        </Box>
      </Modal>
    </>
  );
}
