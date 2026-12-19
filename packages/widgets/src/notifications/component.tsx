"use client";

import { useEffect, useMemo, useState } from "react";
import { ActionIcon, Avatar, Badge, Card, Flex, Group, ScrollArea, SimpleGrid, Stack, Text } from "@mantine/core";
import { useShallowEffect } from "@mantine/hooks";
import { IconClock, IconExternalLink, IconRefresh, IconTrash, IconVolume } from "@tabler/icons-react";
import { isCancelledError, useQueryClient } from "@tanstack/react-query";

import { clientApi } from "@homarr/api/client";
import { useIntegrationsWithInteractAccess } from "@homarr/auth/client";
import { showErrorNotification } from "@homarr/notifications";
import { useOptionalBoard } from "@homarr/boards/context";
import { isRecord, useTimeAgo } from "@homarr/common";
import { useI18n } from "@homarr/translation/client";
import { iconSizes, InlineConfirmButton } from "@homarr/ui";
import { MAX_BULK_NOTIFICATIONS } from "@homarr/validation/widgets/notifications";

import { getSafeApplicationUrl, SAFE_NEW_TAB_REL } from "../common/application-url";
import { getUsableWidgetQueryData } from "../common/query-state";
import type { WidgetComponentProps } from "../definition";
import { useWidgetRuntimeActions } from "../runtime-hooks";
import { NotificationBody } from "./notification-body";
import {
  enableAndTestNotificationSound,
  subscribeToNotificationSound,
  updateNotificationSound,
} from "./notification-sound";
import { getNotificationDisplay } from "./display";
import classes from "./component.module.css";

export default function NotificationsWidget({
  options,
  integrationIds,
  width,
  height,
  isPreview,
  displayMode,
  displayScale = 1,
  widgetRuntimeRef,
}: WidgetComponentProps<"notifications">) {
  const soundEnabled = options.playSound && !isPreview;
  const notificationsQueryInput = { integrationIds };
  const notificationsQuery = clientApi.widget.notifications.getNotifications.useQuery(notificationsQueryInput, {
    refetchIntervalInBackground: soundEnabled,
  });
  const notificationData = getUsableWidgetQueryData(notificationsQuery);
  const notificationIntegrations = useMemo(() => notificationData ?? [], [notificationData]);
  const { isPending } = notificationsQuery;

  const soundIntegrationIds = soundEnabled ? integrationIds.toSorted() : [];
  useShallowEffect(() => {
    if (soundIntegrationIds.length === 0) return;
    return subscribeToNotificationSound(soundIntegrationIds);
  }, [soundIntegrationIds]);

  useEffect(() => {
    if (!soundEnabled || notificationsQuery.isError) return;
    updateNotificationSound(notificationIntegrations);
  }, [soundEnabled, notificationsQuery.isError, notificationIntegrations]);

  const t = useI18n("widget.notifications");
  const tCommon = useI18n("common");

  const board = useOptionalBoard();
  const interactIntegrations = useIntegrationsWithInteractAccess();
  const utils = clientApi.useUtils();
  const queryClient = useQueryClient();
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const deleteNotification = clientApi.widget.notifications.deleteNotification.useMutation({
    onSuccess: () => utils.widget.notifications.getNotifications.invalidate(),
    onError: () => showErrorNotification({ title: t("deleteFailed"), message: t("deleteFailedMessage") }),
  });
  const isDeleting = isDeletingAll || deleteNotification.isPending;
  const actionsBlocked = isDeleting || notificationsQuery.isFetching || notificationsQuery.isError;
  const refreshNotifications = async () => {
    if (notificationsQuery.isFetching || isDeleting) return;
    const { queryKey } = utils.widget.notifications.getNotifications.queryOptions(notificationsQueryInput);
    try {
      await queryClient.fetchQuery({
        queryKey,
        staleTime: 0,
        retry: false,
        queryFn: async ({ signal }) => {
          const refreshedData = await utils.client.widget.notifications.getNotifications.query(
            { ...notificationsQueryInput, forceRefresh: true },
            { signal },
          );
          const previous = queryClient.getQueryData(queryKey);
          if (!previous) return refreshedData;

          const previousById = new Map(previous.map((entry) => [entry.integration.id, entry]));
          return refreshedData.map((entry) => {
            const previousEntry = previousById.get(entry.integration.id);
            if (!previousEntry) return entry;
            if (entry.error) {
              return {
                ...previousEntry,
                integration: { ...previousEntry.integration, sourceRevision: undefined },
                error: entry.error,
              };
            }
            const prior = previousEntry.integration;
            const next = entry.integration;
            if (prior.sourceRevision !== next.sourceRevision) {
              if (
                prior.sourceReadStartedAtMs !== undefined &&
                next.sourceReadStartedAtMs !== undefined &&
                prior.sourceReadStartedAtMs > next.sourceReadStartedAtMs
              )
                return previousEntry;
              return entry;
            }
            if (prior.readStartedAtMs !== undefined && next.readStartUpperBoundMs !== undefined) {
              if (prior.readStartedAtMs > next.readStartUpperBoundMs) return previousEntry;
              return entry;
            }
            if (prior.updatedAt > next.updatedAt) return previousEntry;
            return entry;
          });
        },
      });
    } catch (error) {
      if (isCancelledError(error)) return;
      showErrorNotification({ title: t("refreshFailed"), message: t("refreshFailedMessage") });
    }
  };
  useWidgetRuntimeActions(widgetRuntimeRef, { refresh: refreshNotifications });

  const sortedNotifications = useMemo(
    () =>
      notificationIntegrations
        .flatMap((integration) =>
          integration.data.map((notification) => ({
            ...notification,
            compositeKey: `${integration.integration.id}:${notification.id}`,
            integrationName: integration.integration.name,
            integrationId: integration.integration.id,
            integrationKind: integration.integration.kind,
            sourceRevision: integration.integration.sourceRevision,
            canDelete:
              (integration.integration.kind === "gotify" || integration.integration.kind === "homeAssistant") &&
              interactIntegrations.some(({ id }) => id === integration.integration.id),
          })),
        )
        .sort((entryA, entryB) => entryB.time.getTime() - entryA.time.getTime()),
    [notificationIntegrations, interactIntegrations],
  );
  const eligibleNotifications = sortedNotifications.flatMap((notification) => {
    const { sourceRevision, integrationKind, revision } = notification;
    if (!notification.canDelete || !sourceRevision || (integrationKind === "homeAssistant" && !revision)) return [];
    const { id, integrationId, integrationName, time } = notification;
    return [{ id, integrationId, integrationKind, integrationName, sourceRevision, time, revision }];
  });
  const deletableNotifications = eligibleNotifications.slice(0, MAX_BULK_NOTIFICATIONS);
  const bulkDeleteKey = JSON.stringify(
    deletableNotifications.map(({ integrationId, id, sourceRevision, time, revision }) => [
      integrationId,
      id,
      sourceRevision,
      time,
      revision,
    ]),
  );
  const includesHomeAssistant = deletableNotifications.some(
    ({ integrationKind }) => integrationKind === "homeAssistant",
  );
  const bulkDeleteConfirmationMessage = t("deleteAllConfirmationMessage", {
    count: deletableNotifications.length,
    integrations: [...new Set(deletableNotifications.map(({ integrationName }) => integrationName))].join(", "),
    homeAssistant: String(includesHomeAssistant),
  });
  const deleteAllNotifications = async () => {
    setIsDeletingAll(true);
    try {
      const affectedSources = new Map(
        deletableNotifications.map(({ integrationId, sourceRevision }) => [integrationId, sourceRevision]),
      );
      const results = await Promise.allSettled(
        [...affectedSources].map(([integrationId, sourceRevision]) =>
          utils.client.widget.notifications.deleteNotifications.mutate({
            integrationId,
            sourceRevision,
            notifications: deletableNotifications
              .filter((notification) => notification.integrationId === integrationId)
              .map(({ id, revision }) => ({ id, revision })),
          }),
        ),
      );
      const busy = results.some((result) => result.status === "fulfilled" && result.value.busy);
      const unconfirmed = results.some((result) => {
        if (result.status !== "rejected") return false;
        const error: unknown = result.reason;
        if (!isRecord(error) || !isRecord(error.data)) return true;
        const { code } = error.data;
        return (
          typeof code !== "string" || code === "BAD_GATEWAY" || code === "TIMEOUT" || code === "INTERNAL_SERVER_ERROR"
        );
      });
      const hasDeleteFailures =
        busy || results.some((result) => result.status === "rejected" || result.value.hasFailures);
      try {
        await utils.widget.notifications.getNotifications.cancel();
        await utils.widget.notifications.getNotifications.invalidate(undefined, undefined, { throwOnError: true });
      } catch (error) {
        if (!isCancelledError(error)) {
          showErrorNotification({
            title: t("refreshNotificationsFailed"),
            message: hasDeleteFailures ? t("deleteAndRefreshFailedMessage") : t("refreshNotificationsFailedMessage"),
          });
          return;
        }
      }
      if (hasDeleteFailures) {
        let message = t("deleteAllFailedMessage");
        if (busy) message = t("deleteAllBusyMessage");
        if (unconfirmed) message = t("deleteAllUnconfirmedMessage");
        showErrorNotification({ title: t("deleteAllFailed"), message });
      }
    } finally {
      setIsDeletingAll(false);
    }
  };
  const failedIntegrations = notificationIntegrations.filter(
    (integration): integration is typeof integration & { error: string } => Boolean(integration.error),
  );
  const isAdvanced = displayMode === "advanced";
  let responsiveWidth = width;
  let responsiveHeight = height;
  if (!isAdvanced) {
    responsiveWidth *= displayScale;
    responsiveHeight *= displayScale;
  }
  const isDense = responsiveWidth < 280 || responsiveHeight < 180;
  const isRoomy = width >= 360 && height >= 220;
  const bodyLineClamp = responsiveHeight < 180 ? 1 : isDense ? 2 : responsiveHeight >= 300 ? 8 : 4;
  const notificationDisplay = getNotificationDisplay({
    displayMode,
    hideLogos: options.hideLogos,
    isRoomy: isAdvanced && isRoomy,
    bodyLineClamp,
  });
  const columns = isAdvanced && width >= 720 ? 2 : 1;
  const spacing = !isAdvanced || isRoomy ? "sm" : "xs";
  const isShort = responsiveHeight < 120;
  const shortConfirmationHeight = includesHomeAssistant ? "5.5em" : "3.5em";
  const bulkDeleteButton = deletableNotifications.length > 0 && (
    <Group justify="flex-end">
      <InlineConfirmButton
        key={bulkDeleteKey}
        size="compact-xs"
        mih={isShort ? shortConfirmationHeight : undefined}
        timeout={includesHomeAssistant ? 8_000 : undefined}
        variant="subtle"
        color="red"
        leftSection={<IconTrash style={iconSizes.md} />}
        styles={{
          root: { height: "auto", maxWidth: "100%" },
          label: { whiteSpace: "normal", overflowWrap: "anywhere" },
        }}
        title={bulkDeleteConfirmationMessage}
        loading={isDeletingAll}
        pending={actionsBlocked}
        confirmLabel={bulkDeleteConfirmationMessage}
        onConfirm={deleteAllNotifications}
      >
        {eligibleNotifications.length > MAX_BULK_NOTIFICATIONS
          ? t("deleteFirstButton", { count: MAX_BULK_NOTIFICATIONS })
          : t("deleteAllButton")}
      </InlineConfirmButton>
    </Group>
  );
  const hasNotifications = sortedNotifications.length > 0;
  const widgetControls = (
    <Flex direction={hasNotifications ? "column" : "row"} justify="flex-end" gap={4}>
      <ActionIcon
        size="sm"
        variant="subtle"
        color="gray"
        aria-label={tCommon("action.refresh")}
        title={tCommon("action.refresh")}
        loading={notificationsQuery.isFetching}
        disabled={isDeleting}
        onClick={() => void refreshNotifications()}
      >
        <IconRefresh style={iconSizes.md} />
      </ActionIcon>
      {options.playSound && (
        <ActionIcon
          size="sm"
          variant="subtle"
          aria-label={t("enableAndTestSound")}
          title={t("enableAndTestSound")}
          disabled={isPreview}
          onClick={() => void enableAndTestNotificationSound().catch((error: unknown) => console.error(error))}
        >
          <IconVolume style={iconSizes.md} />
        </ActionIcon>
      )}
    </Flex>
  );

  return (
    <ScrollArea className="scroll-area-w100" w="100%" h="100%" p={isDense ? 4 : "xs"}>
      <Stack w="100%" gap={isAdvanced ? "xs" : "sm"}>
        {!isShort && bulkDeleteButton}
        {!hasNotifications && widgetControls}
        {failedIntegrations.length > 0 && (
          <Group gap={4} wrap="wrap">
            {failedIntegrations.map((integration) => (
              <Badge key={integration.integration.id} color="red" variant="light" size="xs">
                {integration.integration.name}: {tCommon("error")}
              </Badge>
            ))}
          </Group>
        )}
        {isPending ? (
          <Flex justify="center" align="center" mih={96} p="sm">
            <Text size="sm" c="dimmed" ta="center">
              {tCommon("action.loading")}
            </Text>
          </Flex>
        ) : hasNotifications ? (
          <SimpleGrid cols={columns} spacing={spacing} verticalSpacing={spacing}>
            {sortedNotifications.map((notification, index) => {
              const href = getSafeApplicationUrl(notification.href);
              let actionLabel = t("deleteNotification");
              if (notification.integrationKind === "homeAssistant") actionLabel = t("dismissNotification");
              return (
                <Card
                  key={notification.compositeKey}
                  className={isAdvanced ? (columns > 1 ? classes.card : classes.row) : undefined}
                  radius={board?.itemRadius ?? undefined}
                  w="100%"
                  p={isDense ? 6 : "sm"}
                  style={{
                    color: "inherit",
                    textDecoration: "none",
                  }}
                >
                  <Flex gap={!isAdvanced || !isDense ? "sm" : "xs"} align="flex-start" w="100%">
                    {notificationDisplay.showLogos && notification.source?.iconUrl && (
                      <Avatar
                        src={notification.source.iconUrl}
                        alt={notification.source.name}
                        size={isDense ? "xs" : "sm"}
                        radius={board?.itemRadius ?? undefined}
                      />
                    )}

                    <Flex gap={isDense ? 4 : "sm"} direction="column" w="100%" miw={0}>
                      {notification.title && (
                        <Text
                          fz={isAdvanced && isRoomy ? "md" : "sm"}
                          fw={isAdvanced ? 600 : undefined}
                          lh={isAdvanced ? 1.25 : "sm"}
                          lineClamp={isDense ? 1 : 2}
                          title={notification.title}
                        >
                          {notification.title}
                        </Text>
                      )}
                      <NotificationBody
                        body={notification.body}
                        contentType={notification.contentType}
                        format={options.messageFormat}
                        lineClamp={notificationDisplay.bodyLineClamp}
                        dense={isAdvanced && isDense}
                      />

                      <InfoDisplay
                        date={notification.time}
                        source={
                          notificationDisplay.showSource || notificationIntegrations.length > 1
                            ? (notification.source?.name ?? notification.integrationName)
                            : undefined
                        }
                        dense={isDense}
                      />
                    </Flex>
                    {index === Math.min(columns, sortedNotifications.length) - 1 && widgetControls}
                    <Stack gap={4}>
                      {href && (
                        <ActionIcon
                          component="a"
                          href={href}
                          target="_blank"
                          rel={SAFE_NEW_TAB_REL}
                          variant="subtle"
                          color="gray"
                          aria-label={t("openService")}
                          title={t("openService")}
                        >
                          <IconExternalLink style={iconSizes.md} />
                        </ActionIcon>
                      )}
                      {notification.canDelete && (
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label={actionLabel}
                          title={actionLabel}
                          disabled={actionsBlocked || !notification.sourceRevision}
                          onClick={() =>
                            deleteNotification.mutate({
                              integrationId: notification.integrationId,
                              notificationId: notification.id,
                              sourceRevision: notification.sourceRevision,
                            })
                          }
                        >
                          <IconTrash style={iconSizes.md} />
                        </ActionIcon>
                      )}
                    </Stack>
                  </Flex>
                </Card>
              );
            })}
          </SimpleGrid>
        ) : (
          <Flex justify="center" align="center" mih={96} p="sm">
            <Text size="sm" c="dimmed" ta="center">
              {t("noItems")}
            </Text>
          </Flex>
        )}
        {isShort && bulkDeleteButton}
      </Stack>
    </ScrollArea>
  );
}

const InfoDisplay = ({ date, source, dense }: { date: Date; source?: string; dense: boolean }) => {
  const timeAgo = useTimeAgo(date, 30000); // update every 30sec

  return (
    <Group gap={5} align="center" wrap="nowrap">
      <IconClock aria-hidden style={dense ? iconSizes.xs : iconSizes.md} color="var(--mantine-color-dimmed)" />
      <Text size={dense ? "xs" : "sm"} c="dimmed" truncate={dense}>
        {timeAgo}
      </Text>
      {source && <Text c="dimmed">•</Text>}
      {source && (
        <Text size="xs" c="dimmed" truncate="end">
          {source}
        </Text>
      )}
    </Group>
  );
};
