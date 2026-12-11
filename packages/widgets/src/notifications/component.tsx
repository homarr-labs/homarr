"use client";

import { useMemo, useState } from "react";
import { ActionIcon, Avatar, Badge, Card, Flex, Group, ScrollArea, SimpleGrid, Stack, Text } from "@mantine/core";
import { IconClock, IconExternalLink, IconRefresh, IconTrash } from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import { useIntegrationsWithInteractAccess } from "@homarr/auth/client";
import { showErrorNotification } from "@homarr/notifications";
import { useOptionalBoard } from "@homarr/boards/context";
import { useTimeAgo } from "@homarr/common";
import { useI18n } from "@homarr/translation/client";
import { iconSizes } from "@homarr/ui";

import { getSafeApplicationUrl, SAFE_NEW_TAB_REL } from "../common/application-url";
import { getUsableWidgetQueryData } from "../common/query-state";
import type { WidgetComponentProps } from "../definition";
import { NotificationBody } from "./notification-body";
import { getNotificationDisplay } from "./display";
import classes from "./component.module.css";

export default function NotificationsWidget({
  options,
  integrationIds,
  width,
  height,
  displayMode,
  displayScale = 1,
}: WidgetComponentProps<"notifications">) {
  const notificationsQueryInput = { integrationIds };
  const notificationsQuery = clientApi.widget.notifications.getNotifications.useQuery(notificationsQueryInput);
  const notificationData = getUsableWidgetQueryData(notificationsQuery);
  const notificationIntegrations = useMemo(() => notificationData ?? [], [notificationData]);
  const { isPending } = notificationsQuery;

  const t = useI18n("widget.notifications");
  const tCommon = useI18n("common");

  const board = useOptionalBoard();
  const interactIntegrations = useIntegrationsWithInteractAccess();
  const utils = clientApi.useUtils();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const deleteNotification = clientApi.widget.notifications.deleteNotification.useMutation({
    onSuccess: () => utils.widget.notifications.getNotifications.invalidate(),
    onError: () => showErrorNotification({ title: t("deleteFailed"), message: t("deleteFailedMessage") }),
  });
  const refreshNotifications = async () => {
    setIsRefreshing(true);
    try {
      const refreshedData = await utils.client.widget.notifications.getNotifications.query({
        ...notificationsQueryInput,
        forceRefresh: true,
      });
      await utils.widget.notifications.getNotifications.cancel(notificationsQueryInput);
      utils.widget.notifications.getNotifications.setData(notificationsQueryInput, (previous) => {
        if (!previous) return refreshedData;

        const previousById = new Map(previous.map((entry) => [entry.integration.id, entry]));
        // ponytail: skips older successful entries per integration by server updatedAt; partial-failure entries (updatedAt=0) still apply as returned
        return refreshedData.map((entry) => {
          const previousEntry = previousById.get(entry.integration.id);
          if (
            previousEntry &&
            !entry.error &&
            !previousEntry.error &&
            entry.integration.updatedAt.getTime() < previousEntry.integration.updatedAt.getTime()
          ) {
            return previousEntry;
          }
          return entry;
        });
      });
    } catch {
      showErrorNotification({ title: t("refreshFailed"), message: t("refreshFailedMessage") });
    } finally {
      setIsRefreshing(false);
    }
  };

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
          })),
        )
        .sort((entryA, entryB) => entryB.time.getTime() - entryA.time.getTime()),
    [notificationIntegrations],
  );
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

  return (
    <ScrollArea className="scroll-area-w100" w="100%" h="100%" p={isDense ? 4 : "xs"}>
      <Stack w="100%" gap={isAdvanced ? "xs" : "sm"}>
        <Group justify="flex-end" gap="xs" h={24} wrap="nowrap" preventGrowOverflow={false}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            aria-label={tCommon("action.refresh")}
            title={tCommon("action.refresh")}
            loading={notificationsQuery.isFetching || isRefreshing}
            disabled={deleteNotification.isPending}
            onClick={() => void refreshNotifications()}
          >
            <IconRefresh style={iconSizes.md} />
          </ActionIcon>
        </Group>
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
        ) : sortedNotifications.length > 0 ? (
          <SimpleGrid cols={columns} spacing={spacing} verticalSpacing={spacing}>
            {sortedNotifications.map((notification) => {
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
                      {(notification.integrationKind === "gotify" ||
                        notification.integrationKind === "homeAssistant") &&
                        interactIntegrations.some(({ id }) => id === notification.integrationId) && (
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label={actionLabel}
                            title={actionLabel}
                            disabled={deleteNotification.isPending || notificationsQuery.isFetching || isRefreshing}
                            onClick={() =>
                              deleteNotification.mutate({
                                integrationId: notification.integrationId,
                                notificationId: notification.id,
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
