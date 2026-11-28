"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ActionIcon, Box, Button, Group, Modal, Stack, Text, VisuallyHidden } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconMinus, IconPlus, IconSettings } from "@tabler/icons-react";

import { useI18n } from "@homarr/translation/client";

import classes from "./column-settings.module.css";

interface Column {
  accessor: string;
  label: string;
  width: number;
}

interface Props {
  columns: Column[];
  onOrderChange: (order: string[]) => void;
  onWidthChange: (accessor: string, width: number) => void;
}

export function ColumnSettings({ columns, onOrderChange, onWidthChange }: Props) {
  const t = useI18n("widget.beszelSystemTable.columnSettings");
  const [opened, setOpened] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const movedControl = useRef<{ accessor: string; direction: -1 | 1 }>(null);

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
    const width = Math.min(600, Math.max(60, column.width + direction * 20));
    if (width === column.width) return;
    onWidthChange(column.accessor, width);
    setAnnouncement(t("resized", { column: column.label, width }));
  }

  return (
    <>
      <Group justify="flex-end" px={4} style={{ flexShrink: 0 }}>
        <Button
          variant="subtle"
          color="gray"
          size="xs"
          mih={44}
          leftSection={<IconSettings size={16} aria-hidden />}
          aria-haspopup="dialog"
          onClick={(event) => {
            event.stopPropagation();
            setOpened(true);
          }}
        >
          {t("open")}
        </Button>
      </Group>
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("open")} centered>
        <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
        <Box ref={listRef}>
          <Stack component="ol" pl="md" m={0} gap="sm">
            {columns.map((column, index) => (
              <Box component="li" key={column.accessor}>
                <Stack gap={0}>
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600} size="sm" truncate>
                      {column.label}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t("position", { position: index + 1, total: columns.length })}
                    </Text>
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
                    <Text size="xs" c="dimmed" ta="center" w={58}>
                      {t("width", { width: column.width })}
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
