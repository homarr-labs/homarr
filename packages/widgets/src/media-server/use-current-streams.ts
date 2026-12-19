"use client";

import { clientApi } from "@homarr/api/client";
import { isTrpcForbiddenError } from "@homarr/api/query-cache";

import { useDemoReadOnly } from "../demo-read-only";
import { getWidgetRefreshInterval } from "../refresh-interval";

interface CurrentStreamsProps {
  integrationIds: string[];
  options: Record<string, unknown>;
}

export const useCurrentStreams = ({ integrationIds, options }: CurrentStreamsProps, observer?: { poll: boolean }) => {
  const demoReadOnly = useDemoReadOnly();
  const refreshInterval = getWidgetRefreshInterval(options, 10);
  const interval = demoReadOnly ? false : refreshInterval * 1000;
  return clientApi.widget.mediaServer.getCurrentStreams.useQuery(
    { integrationIds, showOnlyPlaying: options.showOnlyPlaying !== false, refreshInterval },
    {
      refetchInterval: observer
        ? ({ state }) => {
            if (!observer.poll || isTrpcForbiddenError(state.error)) return false;
            return interval;
          }
        : interval,
    },
  );
};

export const MediaServerActivityObserver = ({ poll, ...source }: CurrentStreamsProps & { poll: boolean }) => {
  useCurrentStreams(source, { poll });
  return null;
};
