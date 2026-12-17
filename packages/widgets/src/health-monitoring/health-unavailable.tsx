import { Button, Stack, Text } from "@mantine/core";

import { useI18n } from "@homarr/translation/client";

interface HealthUnavailableProps {
  query: { isFetching: boolean; refetch: () => Promise<unknown> };
  isEditMode: boolean;
  clusterName?: string;
  padding?: number;
}

export function HealthUnavailable({ query, isEditMode, clusterName, padding = 10 }: HealthUnavailableProps) {
  const t = useI18n("widget.healthMonitoring.rework");
  return (
    <Stack gap="xs" p={padding} h="100%" justify="safe center" style={{ overflowY: "auto" }}>
      {clusterName && (
        <Text size="sm" fw={600}>
          {clusterName}
        </Text>
      )}
      <Text component="output" size="xs" aria-live="polite">
        {clusterName ? t("clusterUnavailable") : t("unavailableDescription")}
      </Text>
      <Button
        size="compact-sm"
        variant="light"
        disabled={isEditMode}
        loading={query.isFetching}
        onClick={() => void query.refetch()}
        style={{ flexShrink: 0 }}
      >
        {t("clusterRetry")}
      </Button>
    </Stack>
  );
}
