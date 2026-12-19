import { Center, Text } from "@mantine/core";

import { useI18n } from "@homarr/translation/client";

import type { SystemResults } from "./system-observations";

export function SystemReadingsPending({ results }: { results: SystemResults }) {
  const t = useI18n("widget.healthMonitoring.rework");
  return (
    <Center h="100%" p="sm">
      <Text component="output" size="sm" ta="center" aria-live="polite">
        {t("refreshPending", { systems: results.map((result) => result.integrationName).join(", ") })}
      </Text>
    </Center>
  );
}
