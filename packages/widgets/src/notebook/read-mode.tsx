"use client";

import type { MouseEvent as ReactMouseEvent } from "react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActionIcon, Box, ScrollArea, Stack, Typography, useMantineTheme } from "@mantine/core";
import { IconEdit } from "@tabler/icons-react";

import { useI18n } from "@homarr/translation/client";

import actionTargetClasses from "../common/action-target.module.css";
import type { WidgetComponentProps } from "../definition";
import { updateNotebookTaskChecked } from "./canonical-task";
import type { NotebookTaskChange } from "./canonical-task";
import { getNotebookDisplay } from "./display";
import { getNotebookSurface, NotebookSurface, NotebookFooter } from "./surface";
import { getNotebookText, sanitizeNotebookHtml } from "./sanitize-content";
import "./notebook.css";

const iconProps = { size: 30, stroke: 1.5 };

const applyTaskInteractivity = (container: HTMLDivElement, enabled: boolean) => {
  for (const input of container.querySelectorAll("input")) input.disabled = !enabled;
};

interface NotebookReadModeProps extends WidgetComponentProps<"notebook"> {
  onRequestEdit?: () => void;
  onTaskChange?: (content: string, task: NotebookTaskChange) => Promise<void>;
  isLoadingEditor?: boolean;
  isSaving?: boolean;
  saveFailed?: boolean;
  refreshFailed?: boolean;
}

export const NotebookReadMode = ({
  options,
  width,
  height,
  displayScale = 1,
  displayMode = "compact",
  onRequestEdit,
  onTaskChange,
  isLoadingEditor = false,
  isSaving = false,
  saveFailed = false,
  refreshFailed = false,
}: NotebookReadModeProps) => {
  const { primaryColor } = useMantineTheme();
  const t = useI18n("widget.notebook");
  const tCommon = useI18n("common");

  const canChange = onRequestEdit !== undefined;
  const editBlocked = isSaving || isLoadingEditor;
  const canCheck = !!onTaskChange && options.allowReadOnlyCheck && !editBlocked;

  const contentRef = useRef<HTMLDivElement>(null);
  const renderedCanonicalRef = useRef(options.content);
  const [initialHtml] = useState(() => sanitizeNotebookHtml(options.content, true));
  const initialInnerHtml = useMemo(() => ({ __html: initialHtml }), [initialHtml]);

  useLayoutEffect(() => {
    const container = contentRef.current;
    if (!container) return;
    if (options.content !== renderedCanonicalRef.current) {
      renderedCanonicalRef.current = options.content;
      container.innerHTML = sanitizeNotebookHtml(options.content, true);
    }
    applyTaskInteractivity(container, canCheck);
    if (!canCheck || !onTaskChange) return;
    const handleContentChange = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") return;
      const taskItem = target.closest('li[data-type="taskItem"]');
      if (!(taskItem instanceof HTMLElement)) return;
      const taskIndex = Array.from(container.querySelectorAll('li[data-type="taskItem"]')).indexOf(taskItem);
      if (taskIndex < 0) {
        target.checked = !target.checked;
        return;
      }
      const checked = target.checked;
      const previousCanonical = renderedCanonicalRef.current;
      const task = { taskIndex, checked };
      const nextCanonical = updateNotebookTaskChecked(previousCanonical, task);
      taskItem.setAttribute("data-checked", String(checked));
      if (nextCanonical === previousCanonical) return;
      renderedCanonicalRef.current = nextCanonical;
      applyTaskInteractivity(container, false);
      void onTaskChange(nextCanonical, task);
    };
    container.addEventListener("change", handleContentChange);
    return () => container.removeEventListener("change", handleContentChange);
  }, [canCheck, onTaskChange, options.content]);

  const notebookText = useMemo(() => getNotebookText(options.content), [options.content]);

  const handleRequestEdit = useCallback(() => {
    if (editBlocked) return;
    onRequestEdit?.();
  }, [editBlocked, onRequestEdit]);

  const handleDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!canChange) return;
      if (event.target instanceof Element && event.target.closest("button, a")) return;
      handleRequestEdit();
    },
    [canChange, handleRequestEdit],
  );

  const { renderedWidth, renderedHeight, compactSurface, compact } = getNotebookSurface({
    width,
    height,
    displayMode,
    displayScale,
  });
  const display = getNotebookDisplay({
    height: renderedHeight,
    isAdvanced: displayMode === "advanced",
    isEditing: false,
    isSaving,
    showToolbar: options.showToolbar,
  });
  const showDocumentStats = display.showDocumentStats && (displayMode === "advanced" || renderedWidth >= 280);
  return (
    <NotebookSurface compact={compact} onDoubleClick={handleDoubleClick}>
      <Box
        style={{
          backgroundColor: "transparent",
          border: "none",
          borderRadius: "0.5rem",
          display: "flex",
          flexDirection: "column",
          flex: "1 1 auto",
          height: "auto",
          minHeight: 0,
        }}
      >
        <ScrollArea
          pl={compactSurface ? 4 : 12}
          pt={compactSurface ? 4 : 12}
          styles={{
            root: { flex: "1 1 auto", height: "100%", minHeight: 0 },
            content: { height: "100%", minHeight: 0 },
          }}
        >
          <Typography style={{ height: "100%" }}>
            <div
              style={{
                backgroundColor: "transparent",
                height: "100%",
                padding: renderedHeight < 120 ? "0.25rem" : "0.5rem",
              }}
            >
              <div
                ref={contentRef}
                className="tiptap ProseMirror homarr-notebook-read-mode"
                style={{
                  backgroundColor: "transparent",
                  fontSize: "var(--mantine-font-size-md)",
                  height: "100%",
                  padding: "var(--mantine-spacing-md)",
                }}
                dangerouslySetInnerHTML={initialInnerHtml}
              />
            </div>
          </Typography>
        </ScrollArea>
      </Box>
      <NotebookFooter
        saveError={saveFailed ? t("saveFailed") : null}
        refreshFailed={refreshFailed}
        showDocumentStats={showDocumentStats}
        text={notebookText}
      />
      {canChange && (
        <Stack pos="absolute" top={7} right={7} gap={7} style={{ zIndex: 1 }}>
          <ActionIcon
            className={`homarr-notebook-action ${actionTargetClasses.root}`}
            title={tCommon("action.edit")}
            aria-label={tCommon("action.edit")}
            color={primaryColor}
            variant="light"
            size={30}
            disabled={editBlocked}
            loading={isLoadingEditor}
            onClick={handleRequestEdit}
          >
            <IconEdit {...iconProps} />
          </ActionIcon>
        </Stack>
      )}
    </NotebookSurface>
  );
};
