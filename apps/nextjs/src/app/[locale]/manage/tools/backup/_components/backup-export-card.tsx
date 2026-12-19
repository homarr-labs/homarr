"use client";

import { useState } from "react";
import { Alert, Button, Card, DownloadTrigger, Group, Stack, Text, Title } from "@mantine/core";
import { IconAlertTriangle, IconDatabaseExport, IconDownload } from "@tabler/icons-react";

import { useI18n } from "@homarr/translation/client";

import { DangerousActionConfirmation } from "~/components/backup/dangerous-action-confirmation";

export const BackupExportCard = () => {
  const t = useI18n("management.page.tool.backup.export");
  const tBackup = useI18n("management.page.tool.backup");
  const tCommon = useI18n("common");
  const [error, setError] = useState<string | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);

  const fetchBackup = async () => {
    setError(null);
    const response = await fetch("/api/backup/export");
    if (!response.ok) {
      const errorMessage = await response.json().then(
        (data) => data.error,
        () => `Server returned ${response.status}`,
      );
      throw new Error(errorMessage ?? t("error"));
    }

    const filename = response.headers.get("Content-Disposition")?.match(/filename="(.+)"/)?.[1] ?? "homarr-backup.zip";
    const blob = await response.blob();
    return new File([blob], filename, { type: blob.type });
  };

  return (
    <Card>
      <Stack gap="sm">
        <Group gap="sm">
          <IconDatabaseExport size={24} />
          <Title order={4}>{t("title")}</Title>
        </Group>
        <Text size="sm" c="dimmed">
          {t("description")}
        </Text>
        {error && (
          <Alert color="red" icon={<IconAlertTriangle size={16} />}>
            {error}
          </Alert>
        )}

        {showConfirm ? (
          <DownloadTrigger
            data={fetchBackup}
            onDownloadComplete={() => setShowConfirm(false)}
            onError={(err) => setError(err instanceof Error ? err.message : t("error"))}
          >
            {({ download, loading }) => (
              <DangerousActionConfirmation
                title={t("confirm.title")}
                warningTitle={t("confirm.warningTitle")}
                warningBody={t("confirm.warningBody")}
                typePrompt={tBackup("confirm.typePrompt", { phrase: "I understand" })}
                submitLabel={t("confirm.submit")}
                submitIcon={<IconDownload size={16} />}
                cancelLabel={tCommon("action.cancel")}
                onConfirm={download}
                onCancel={() => setShowConfirm(false)}
                disabled={loading}
                color="orange"
              />
            )}
          </DownloadTrigger>
        ) : (
          <Group>
            <Button leftSection={<IconDownload size={16} />} onClick={() => setShowConfirm(true)}>
              {t("button")}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
};
