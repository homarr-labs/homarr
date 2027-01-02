"use client";

import { ActionIcon, Alert, Button, Code, Group, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { IconCheck, IconCopy, IconPlugConnected } from "@tabler/icons-react";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { useI18n } from "@homarr/translation/client";
import { SectionCard } from "@homarr/ui";

type DiscoveryResult = RouterOutputs["serverSettings"]["testOidcDiscovery"];

interface OidcSettingsProps {
  callbackUrl: string;
  isEnabled: boolean;
}

export const OidcSettings = ({ callbackUrl, isEnabled }: OidcSettingsProps) => {
  const t = useI18n("management.page.settings.section.oidc");

  return (
    <SectionCard title={t("title")}>
      <Text c="dimmed" size="sm">
        {t("description")}
      </Text>
      <CallbackUrl callbackUrl={callbackUrl} />
      {isEnabled ? (
        <DiscoveryTest />
      ) : (
        <Text c="dimmed" size="sm">
          {t("discovery.notEnabled")}
        </Text>
      )}
    </SectionCard>
  );
};

const CallbackUrl = ({ callbackUrl }: Pick<OidcSettingsProps, "callbackUrl">) => {
  const t = useI18n("management.page.settings.section.oidc.callbackUrl");
  const tAction = useI18n("common.action");
  const clipboard = useClipboard();
  const copyLabel = clipboard.copied ? tAction("copied") : tAction("copy");

  return (
    <TextInput
      readOnly
      label={t("label")}
      description={t("description")}
      value={callbackUrl}
      // The clipboard is only available on localhost or secure connections (https)
      error={clipboard.error ? t("copyError") : undefined}
      rightSection={
        <Tooltip label={copyLabel}>
          <ActionIcon
            variant="subtle"
            color={clipboard.copied ? "green" : "gray"}
            onClick={() => clipboard.copy(callbackUrl)}
            aria-label={copyLabel}
          >
            {clipboard.copied ? <IconCheck size={16} aria-hidden /> : <IconCopy size={16} aria-hidden />}
          </ActionIcon>
        </Tooltip>
      }
    />
  );
};

const DiscoveryTest = () => {
  const t = useI18n("management.page.settings.section.oidc.discovery");
  const { mutate, isPending, data, isError } = clientApi.serverSettings.testOidcDiscovery.useMutation();

  return (
    <Stack gap="md">
      <Group>
        <Button
          variant="default"
          leftSection={<IconPlugConnected size={16} aria-hidden />}
          loading={isPending}
          onClick={() => mutate()}
        >
          {t("test")}
        </Button>
      </Group>
      {isError && (
        <Alert color="red" title={t("error.title")}>
          {t("error.notRun")}
        </Alert>
      )}
      {data && <DiscoveryResultAlert result={data} />}
    </Stack>
  );
};

const DiscoveryResultAlert = ({ result }: { result: DiscoveryResult }) => {
  const t = useI18n("management.page.settings.section.oidc.discovery");

  if (!result.success) {
    return (
      <Alert color="red" title={t("error.title")}>
        <Stack gap="xs">
          <DiscoveryFailureMessage result={result} />
          <DiscoveryField label={t("field.url")} value={result.discoveryUrl} />
        </Stack>
      </Alert>
    );
  }

  return (
    <Alert color="green" title={t("success")}>
      <Stack gap="xs">
        <DiscoveryField label={t("field.url")} value={result.discoveryUrl} />
        <DiscoveryField label={t("field.issuer")} value={result.issuer} />
        <DiscoveryField label={t("field.authorizationEndpoint")} value={result.endpoints.authorization_endpoint} />
        <DiscoveryField label={t("field.tokenEndpoint")} value={result.endpoints.token_endpoint} />
        <DiscoveryField label={t("field.userinfoEndpoint")} value={result.endpoints.userinfo_endpoint} />
      </Stack>
    </Alert>
  );
};

const DiscoveryFailureMessage = ({ result }: { result: Extract<DiscoveryResult, { success: false }> }) => {
  const t = useI18n("management.page.settings.section.oidc.discovery.error");

  switch (result.reason) {
    case "requestFailed":
      return (
        <>
          <Text size="sm">{t("requestFailed")}</Text>
          {result.details && <Code block>{result.details}</Code>}
        </>
      );
    case "unexpectedStatus":
      return <Text size="sm">{t("unexpectedStatus", { status: String(result.status) })}</Text>;
    case "issuerMismatch":
      return (
        <Text size="sm">{t("issuerMismatch", { expected: result.expectedIssuer, actual: result.actualIssuer })}</Text>
      );
    case "missingEndpoints":
      return <Text size="sm">{t("missingEndpoints", { endpoints: result.endpoints.join(", ") })}</Text>;
    default:
      return <Text size="sm">{t(result.reason)}</Text>;
  }
};

const DiscoveryField = ({ label, value }: { label: string; value: string }) => (
  <Stack gap={4}>
    <Text size="sm" fw={500}>
      {label}
    </Text>
    <Code style={{ overflowWrap: "anywhere", alignSelf: "flex-start" }}>{value}</Code>
  </Stack>
);
