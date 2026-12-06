"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ThreadListItemPrimitive, ThreadListPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import {
  ActionIcon,
  Button,
  DownloadTrigger,
  Group,
  Loader,
  Popover,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import {
  IconCheck,
  IconDotsVertical,
  IconFileExport,
  IconHistory,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from "@tabler/icons-react";

import { fetchApi } from "@homarr/api/client";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { InlineConfirmActionIcon } from "@homarr/ui";

import classes from "./assistant-panel.module.css";
import {
  buildAssistantConversationMarkdown,
  createAssistantMarkdownFile,
  getAssistantConversationExportFilename,
} from "./assistant-conversation-export";

const HistorySelectContext = createContext<() => void>(() => undefined);

const ThreadListItem = () => {
  const t = useI18n("assistant");
  const actionT = useI18n("common.action");
  const aui = useAui();
  const onSelect = useContext(HistorySelectContext);
  const remoteId = useAuiState((state) => state.threadListItem.remoteId);
  const title = useAuiState((state) => state.threadListItem.title);
  const [actionsOpened, setActionsOpened] = useState(false);
  const [renameOpened, setRenameOpened] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nextTitle, setNextTitle] = useState(title ?? "");
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renameOpened) renameInputRef.current?.focus();
  }, [renameOpened]);

  const fetchConversationFile = async () => {
    if (!remoteId) throw new Error("Conversation has not been saved yet");
    const conversation = await fetchApi.assistant.getThread.query({ threadId: remoteId });
    return createAssistantMarkdownFile(
      buildAssistantConversationMarkdown(conversation),
      getAssistantConversationExportFilename(conversation.thread.title ?? title, remoteId),
    );
  };

  const renameConversation = async () => {
    const trimmedTitle = nextTitle.trim();
    if (!trimmedTitle || renaming) return;
    setRenaming(true);
    try {
      await aui.threadListItem().rename(trimmedTitle);
      setRenameOpened(false);
      setActionsOpened(false);
    } catch {
      showErrorNotification({
        title: t("renameConversation.failedTitle"),
        message: t("renameConversation.failedDescription"),
      });
    } finally {
      setRenaming(false);
    }
  };

  const deleteConversation = async () => {
    try {
      await aui.threadListItem().delete();
    } catch {
      showErrorNotification({
        title: t("deleteConversation.failedTitle"),
        message: t("deleteConversation.failedDescription"),
      });
    }
  };

  return (
    <DownloadTrigger
      data={fetchConversationFile}
      onError={() =>
        showErrorNotification({
          title: t("exportConversation.failedTitle"),
          message: t("exportConversation.failedDescription"),
        })
      }
    >
      {({ download: exportConversation, loading: exporting }) => {
        if (renameOpened) {
          return (
            <ThreadListItemPrimitive.Root className={classes.historyItem}>
              <TextInput
                ref={renameInputRef}
                className={classes.historyRenameInput}
                value={nextTitle}
                onChange={(event) => setNextTitle(event.currentTarget.value)}
                aria-label={t("renameConversation.label")}
                maxLength={72}
                size="xs"
                onKeyDown={(event) => {
                  if (event.key === "Enter") void renameConversation();
                  if (event.key === "Escape" && !renaming) setRenameOpened(false);
                }}
              />
              <ActionIcon
                variant="subtle"
                color="green"
                size="sm"
                aria-label={t("renameConversation.save")}
                disabled={!nextTitle.trim()}
                loading={renaming}
                loaderProps={{ type: "bars" }}
                onClick={() => void renameConversation()}
              >
                <IconCheck size={15} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                aria-label={actionT("cancel")}
                disabled={renaming}
                onClick={() => setRenameOpened(false)}
              >
                <IconX size={15} />
              </ActionIcon>
            </ThreadListItemPrimitive.Root>
          );
        }

        return (
          <ThreadListItemPrimitive.Root className={classes.historyItem}>
            <ThreadListItemPrimitive.Trigger asChild>
              <UnstyledButton className={classes.historyItemTrigger} title={title} onClick={onSelect}>
                <Text component="span" size="sm" fw={500} truncate>
                  <ThreadListItemPrimitive.Title fallback={t("newConversation")} />
                </Text>
              </UnstyledButton>
            </ThreadListItemPrimitive.Trigger>
            {actionsOpened && (
              <Group className={classes.historyItemActions} gap={1} wrap="nowrap">
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  title={t("renameConversation.action")}
                  aria-label={t("renameConversation.action")}
                  onClick={() => {
                    setNextTitle(title ?? "");
                    setRenameOpened(true);
                  }}
                >
                  <IconPencil size={14} />
                </ActionIcon>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  loading={exporting}
                  loaderProps={{ type: "bars" }}
                  disabled={!remoteId}
                  title={t("exportConversation.action")}
                  aria-label={t("exportConversation.action")}
                  onClick={exportConversation}
                >
                  <IconFileExport size={14} />
                </ActionIcon>
                <InlineConfirmActionIcon
                  variant="subtle"
                  color="red"
                  size="sm"
                  title={actionT("delete")}
                  aria-label={actionT("delete")}
                  confirmLabel={t("deleteConversation.description", { title: title ?? t("newConversation") })}
                  confirmationAriaLabel={t("deleteConversation.title")}
                  confirmationChildren={<IconCheck size={14} />}
                  onConfirm={deleteConversation}
                >
                  <IconTrash size={14} />
                </InlineConfirmActionIcon>
              </Group>
            )}
            <ActionIcon
              className={classes.historyItemMenu}
              variant="subtle"
              color="gray"
              size="sm"
              title={t("conversationActions")}
              aria-label={t("conversationActions")}
              aria-expanded={actionsOpened}
              onClick={() => setActionsOpened((current) => !current)}
            >
              {actionsOpened ? <IconX size={15} /> : <IconDotsVertical size={15} />}
            </ActionIcon>
          </ThreadListItemPrimitive.Root>
        );
      }}
    </DownloadTrigger>
  );
};

const ThreadHistoryStatus = () => {
  const t = useI18n("assistant");
  const aui = useAui();
  const isLoading = useAuiState((state) => state.threads.isLoading);
  const hasLoadError = useAuiState((state) => state.threads.loadError !== undefined);
  const switchErrorThreadId = useAuiState((state) => state.threads.switchError?.threadId);
  const isEmpty = useAuiState((state) => state.threads.threadIds.length === 0);

  if (hasLoadError || switchErrorThreadId !== undefined) {
    const retry = () => {
      const action =
        switchErrorThreadId === undefined ? aui.threads().reload() : aui.threads().switchToThread(switchErrorThreadId);
      void Promise.resolve(action).catch(() => undefined);
    };
    return (
      <Stack align="center" gap={6} py="md">
        <Text size="xs" c="dimmed" ta="center">
          {hasLoadError ? t("historyError.load") : t("historyError.switch")}
        </Text>
        <Button variant="light" size="compact-xs" onClick={retry}>
          {t("historyError.retry")}
        </Button>
      </Stack>
    );
  }

  if (isLoading && isEmpty) {
    return (
      <Group justify="center" py="md">
        <Loader size="sm" type="dots" />
      </Group>
    );
  }

  return null;
};

const ThreadHistory = ({ onSelect, compact }: { onSelect: () => void; compact: boolean }) => {
  const t = useI18n("assistant");
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const threadItems = useAuiState((state) => state.threads.threadItems);
  const hasMatchingConversation = threadItems.some((item) => {
    const itemTitle = item.title ?? t("newConversation");
    return itemTitle.toLocaleLowerCase().includes(normalizedQuery);
  });
  return (
    <HistorySelectContext.Provider value={onSelect}>
      <Stack className={classes.historyMenu} gap="xs" p="xs">
        {compact ? (
          <Group justify="space-between" gap="xs" wrap="nowrap" px="xs">
            <Text size="sm" fw={600}>
              {t("conversations")}
            </Text>
            <ThreadListPrimitive.New asChild>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                title={t("newConversation")}
                aria-label={t("newConversation")}
                onClick={onSelect}
              >
                <IconPlus size={16} />
              </ActionIcon>
            </ThreadListPrimitive.New>
          </Group>
        ) : (
          <>
            <Group gap="xs" wrap="nowrap" px={4} pt={4}>
              <ThreadListPrimitive.New asChild>
                <Button variant="light" leftSection={<IconPlus size={16} />} fullWidth onClick={onSelect}>
                  {t("newConversation")}
                </Button>
              </ThreadListPrimitive.New>
            </Group>
            <Group gap="xs" px="xs" mt="xs">
              <IconHistory size={14} />
              <Text size="sm" fw={600} c="dimmed">
                {t("conversations")}
              </Text>
            </Group>
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              leftSection={<IconSearch size={15} />}
              placeholder={t("searchConversations")}
              aria-label={t("searchConversations")}
              size="xs"
            />
          </>
        )}
        <ScrollArea.Autosize mah="min(24rem, 55dvh)" type="auto" scrollbars="y" offsetScrollbars>
          <Stack gap={3}>
            <ThreadListPrimitive.Items>
              {({ threadListItem }) => {
                const itemTitle = threadListItem.title ?? t("newConversation");
                if (!compact && normalizedQuery && !itemTitle.toLocaleLowerCase().includes(normalizedQuery))
                  return null;
                return <ThreadListItem />;
              }}
            </ThreadListPrimitive.Items>
            <ThreadHistoryStatus />
            {!compact && normalizedQuery && !hasMatchingConversation && (
              <Text size="xs" c="dimmed" ta="center" py="md">
                {t("noMatchingConversations")}
              </Text>
            )}
          </Stack>
        </ScrollArea.Autosize>
      </Stack>
    </HistorySelectContext.Provider>
  );
};

export const ConversationHistory = ({ compact = false }: { compact?: boolean }) => {
  const t = useI18n("assistant");
  const [opened, setOpened] = useState(false);
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      width="min(22rem, calc(100vw - 1rem))"
      shadow="md"
      withinPortal
    >
      <Popover.Target>
        <Button
          className={classes.historyButton}
          variant="subtle"
          color="gray"
          size={compact ? "xs" : "compact-sm"}
          leftSection={<IconHistory size={16} />}
          classNames={{ section: classes.historyButtonSection, label: classes.historyButtonLabel }}
          onClick={() => setOpened((current) => !current)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && opened) {
              event.stopPropagation();
              setOpened(false);
            }
          }}
          aria-label={opened ? t("closeHistory") : t("openHistory")}
        >
          {t("conversations")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown className={compact ? classes.widgetHistoryDropdown : undefined} p={0}>
        <ThreadHistory compact={compact} onSelect={() => setOpened(false)} />
      </Popover.Dropdown>
    </Popover>
  );
};
