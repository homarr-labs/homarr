// PROTOTYPE (throwaway): four Smart Stack container variants for #7775, switchable via ?variant=a|b|c|d.
// Run: DEMO_MODE=true + UNSAFE_ENABLE_MOCK_INTEGRATION=true in .env, `bun run db:migration:sqlite:run`, `bun run dev`,
// log in as demo, open /prototype/container-stack. Extra params: edit=1, options=1, freeze=mid, reduced=1, paused=1, start=N.
import { redirect } from "next/navigation";
import { AppShellMain } from "@mantine/core";

import { getHomeBoardAsync } from "@homarr/api/board-server";
import { IntegrationProvider } from "@homarr/auth/client";
import { auth } from "@homarr/auth/next";
import { getIntegrationsWithPermissionsAsync } from "@homarr/auth/server";
import { BoardPreviewProvider } from "@homarr/boards/context";
import { db, eq } from "@homarr/db";
import { integrations as integrationsTable } from "@homarr/db/schema";
import { ModalProvider } from "@homarr/modals";

import { MainHeader } from "~/components/layout/header";
import { ClientShell } from "~/components/layout/shell";
import { PrototypeContainerStack } from "./_prototype-container-stack";

export default async function PrototypeContainerStackPage() {
  if (process.env.NODE_ENV === "production") redirect("/");
  const session = await auth();
  if (!session) redirect(`/auth/login?callbackUrl=${encodeURIComponent("/prototype/container-stack")}`);

  const [integrations, board] = await Promise.all([getIntegrationsWithPermissionsAsync(session), getHomeBoardAsync()]);
  const mockIntegration = await db.query.integrations.findFirst({ where: eq(integrationsTable.kind, "mock") });
  const mockIntegrationId = mockIntegration?.id ?? null;

  return (
    <IntegrationProvider integrations={integrations}>
      <BoardPreviewProvider board={board}>
        <ModalProvider>
          <ClientShell hasNavigation={false}>
            <MainHeader />
            <AppShellMain>
              <PrototypeContainerStack mockIntegrationId={mockIntegrationId} />
            </AppShellMain>
          </ClientShell>
        </ModalProvider>
      </BoardPreviewProvider>
    </IntegrationProvider>
  );
}
