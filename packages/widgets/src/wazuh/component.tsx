"use client";

import { useCallback, useRef } from "react";
import { Box, Tabs, Tooltip } from "@mantine/core";
import {
  IconChartAreaLine,
  IconDevicesPc,
  IconFileAlert,
  IconListNumbers,
  IconLockExclamation,
  IconShieldHalfFilled,
  IconBug,
  IconShieldBolt,
} from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import { useSession } from "@homarr/auth/client";
import { constructBoardPermissions } from "@homarr/auth/shared";
import { useOptionalBoard } from "@homarr/boards/context";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import type { TablerIcon } from "@homarr/ui";

import classes from "./component.module.css";

import type { WidgetComponentProps } from "../definition";
import type { WazuhView } from "./views";
import { getVisibleWazuhViews, getWazuhOptionsScope, resolveWazuhView } from "./views";
import { WazuhAgentsView } from "./views/agents";
import { WazuhAlertsView } from "./views/alerts";
import { WazuhAuthFailuresView } from "./views/auth-failures";
import { WazuhFimView } from "./views/fim";
import { WazuhOverviewView } from "./views/overview";
import { WazuhTimelineView } from "./views/timeline";
import { WazuhTopView } from "./views/top";
import { WazuhVulnerabilitiesView } from "./views/vulnerabilities";
import type { WazuhViewProps } from "./view-props";

const viewIcons: Record<WazuhView, TablerIcon> = {
  overview: IconShieldHalfFilled,
  alerts: IconShieldBolt,
  timeline: IconChartAreaLine,
  top: IconListNumbers,
  agents: IconDevicesPc,
  vulnerabilities: IconBug,
  fim: IconFileAlert,
  authFailures: IconLockExclamation,
};

const viewComponents: Record<WazuhView, (props: WazuhViewProps) => React.ReactNode> = {
  overview: WazuhOverviewView,
  alerts: WazuhAlertsView,
  timeline: WazuhTimelineView,
  top: WazuhTopView,
  agents: WazuhAgentsView,
  vulnerabilities: WazuhVulnerabilitiesView,
  fim: WazuhFimView,
  authFailures: WazuhAuthFailuresView,
};

export default function WazuhWidget(props: WidgetComponentProps<"wazuh">) {
  const { options, setOptions, boardId, itemId } = props;
  const t = useI18n("widget.wazuh");
  const board = useOptionalBoard();
  const instanceId = board?.items.find((item) => item.id === itemId)?.instanceId;
  const { data: session } = useSession();
  const hasChangeAccess = board ? constructBoardPermissions(board, session).hasChangeAccess : false;
  const savePendingRef = useRef(false);
  const {
    mutateAsync: saveItemOptions,
    isPending,
    variables,
  } = clientApi.widget.options.saveGuardedItemOptions.useMutation({
    scope: getWazuhOptionsScope(boardId, itemId),
  });

  const visibleViews = getVisibleWazuhViews(options.visibleViews);
  const pendingView = isPending && variables.expectedInstanceId === instanceId;
  const view = resolveWazuhView(pendingView ? variables.newOptions.view : options.view, visibleViews);

  const handleViewChange = useCallback(
    async (value: string | null) => {
      if (!value || value === options.view || savePendingRef.current) return;
      const newOptions = { view: value as WazuhView };
      if (!hasChangeAccess || !boardId || !itemId || instanceId === undefined) {
        setOptions({ newOptions });
        return;
      }
      savePendingRef.current = true;
      try {
        await saveItemOptions({ boardId, itemId, expectedInstanceId: instanceId, newOptions });
      } catch {
        showErrorNotification({ title: t("error.viewSaveTitle"), message: t("error.viewSaveMessage") });
      } finally {
        savePendingRef.current = false;
      }
    },
    [boardId, hasChangeAccess, instanceId, itemId, options.view, saveItemOptions, setOptions, t],
  );

  if (visibleViews.length <= 1) {
    const View = viewComponents[view];
    return (
      <Box className={classes.root} data-view={view}>
        <View {...props} />
      </Box>
    );
  }

  return (
    <Tabs
      value={view}
      onChange={handleViewChange}
      variant="pills"
      radius="sm"
      className={classes.root}
      data-view={view}
    >
      <Tabs.List className={classes.tabs} style={{ flexWrap: "nowrap" }} aria-label={t("name")}>
        {visibleViews.map((value) => {
          const Icon = viewIcons[value];
          return (
            <Tooltip key={value} label={t(`view.${value}`)} withArrow openDelay={200}>
              <Tabs.Tab value={value} px={8} py={4} aria-label={t(`view.${value}`)}>
                <Icon size={16} stroke={1.8} />
              </Tabs.Tab>
            </Tooltip>
          );
        })}
      </Tabs.List>
      {visibleViews.map((value) => {
        const View = viewComponents[value];
        // Every tab has a panel so aria-controls/aria-labelledby resolve; only the active one renders its view.
        return (
          <Tabs.Panel key={value} value={value} className={classes.panel}>
            <View {...props} />
          </Tabs.Panel>
        );
      })}
    </Tabs>
  );
}
