import type { ComponentProps, PropsWithChildren } from "react";
import { Box, Group, Text, Tooltip } from "@mantine/core";

import { useI18n } from "@homarr/translation/client";

export const getNotebookSurface = ({
  width,
  height,
  displayMode,
  displayScale,
}: {
  width: number;
  height: number;
  displayMode?: "compact" | "advanced";
  displayScale: number;
}) => {
  let scale = 1;
  if (displayMode !== "advanced" && Number.isFinite(displayScale) && displayScale > 0) scale = displayScale;
  const renderedWidth = width * scale;
  const renderedHeight = height * scale;
  const compactSurface = renderedWidth < 280 || renderedHeight < 240;
  return { renderedWidth, renderedHeight, compactSurface, compact: displayMode === "compact" && compactSurface };
};

export const NotebookSurface = ({
  compact,
  onDoubleClick,
  children,
}: PropsWithChildren<{
  compact: boolean;
  onDoubleClick?: ComponentProps<"div">["onDoubleClick"];
}>) => (
  <Box
    className="homarr-notebook"
    data-notebook-compact={compact || undefined}
    h="100%"
    onDoubleClick={onDoubleClick}
    style={{ display: "flex", flexDirection: "column", minHeight: 0, position: "relative" }}
  >
    {children}
  </Box>
);

export const NotebookFooter = ({
  saveError,
  refreshFailed = false,
  showDocumentStats,
  text,
}: {
  saveError: string | null;
  refreshFailed?: boolean;
  showDocumentStats: boolean;
  text: string;
}) => {
  const t = useI18n("widget.notebook");
  const message = refreshFailed ? t("refreshFailed") : saveError;
  if (!message && !showDocumentStats) return null;
  const trimmed = text.trim();
  const stats = { characters: trimmed.length, words: trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length };
  return (
    <Group
      w="100%"
      justify="flex-end"
      gap="xs"
      px={8}
      pb={4}
      style={{ flex: "0 0 auto", pointerEvents: message ? undefined : "none" }}
    >
      {message && (
        <Tooltip label={message} multiline>
          <Text component="output" size="xs" c={refreshFailed ? "orange" : "red"} lineClamp={2} maw={320} tabIndex={0}>
            {message}
          </Text>
        </Tooltip>
      )}
      {showDocumentStats && !refreshFailed && (
        <Text size="xs" c="light-dark(var(--mantine-color-gray-7), var(--mantine-color-dark-1))">
          {t("documentStats", stats)}
        </Text>
      )}
    </Group>
  );
};
