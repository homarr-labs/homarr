import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Stack } from "@mantine/core";

import { api } from "@homarr/api/server";
import { auth } from "@homarr/auth/next";
import { createOidcCallbackUrl, isProviderEnabled } from "@homarr/auth/server";
import { getI18n } from "@homarr/translation/server";

import { ManagePageLayout } from "~/components/manage/manage-page-layout";
import { OidcSettings } from "./_components/oidc-settings";
import { SettingsForm } from "./_components/settings-form";

export async function generateMetadata() {
  const t = await getI18n("management");

  return {
    title: t("metaTitle"),
  };
}

export default async function SettingsPage() {
  const session = await auth();

  if (!session?.user.permissions.includes("admin")) {
    notFound();
  }

  const [serverSettings, selectableBoards, selectableSearchEngines, tSettings, requestHeaders] = await Promise.all([
    api.serverSettings.getAll(),
    api.board.getPublicBoards(),
    api.searchEngine.getSelectable({ withIntegrations: false }),
    getI18n("management.page.settings"),
    headers(),
  ]);

  return (
    <ManagePageLayout title={tSettings("title")}>
      <Stack gap="xl">
        <SettingsForm
          initialData={serverSettings}
          selectableBoards={selectableBoards}
          selectableSearchEngines={selectableSearchEngines}
        />
        <OidcSettings callbackUrl={createOidcCallbackUrl(requestHeaders)} isEnabled={isProviderEnabled("oidc")} />
      </Stack>
    </ManagePageLayout>
  );
}
