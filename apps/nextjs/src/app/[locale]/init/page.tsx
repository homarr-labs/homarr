import { headers } from "next/headers";

import { getOnboardingClaimTokenFromCookieHeader, isOnboardingClaimValidAsync } from "@homarr/api/onboarding-claim";
import { normalizeOnboardingStep } from "@homarr/api/onboarding-step";
import { auth } from "@homarr/auth/next";
import { isProviderEnabled } from "@homarr/auth/server";
import { extractBaseUrlFromHeaders } from "@homarr/common";
import { dbEnv } from "@homarr/core/infrastructure/db/env";
import { db, eq } from "@homarr/db";
import { groups } from "@homarr/db/schema";
import { everyoneGroup } from "@homarr/definitions";
import { env as dockerEnv } from "@homarr/docker/env";
import { OnboardingStudio } from "@homarr/onboarding";
import { resolveHomarrUrlConfig } from "@homarr/workshop/schema";

import { DatabaseRestoreFlow } from "~/components/backup";
import { env } from "~/env";
import { getPackageVersion } from "~/versions/package-reader";
import { AssistantConfiguration } from "../manage/assistant/_components/assistant-configuration";

interface InitPageProps {
  searchParams: Promise<{ setupRecovery?: string | string[] }>;
}

const parseSetupRecovery = (value: string | string[] | undefined) => {
  if (value === "alreadyComplete" || value === "unconfirmed") return value;
  if (typeof value !== "string" || !/^[1-9]\d{0,3}$/.test(value)) return undefined;
  return Number(value);
};

export default async function InitPage({ searchParams }: InitPageProps) {
  const [state, session, requestHeaders, firstUser, query] = await Promise.all([
    db.query.onboarding.findFirst(),
    auth(),
    headers(),
    db.query.users.findFirst({ columns: { id: true } }),
    searchParams,
  ]);
  const canConfigurePrivileged = session?.user.permissions.includes("admin") ?? false;
  const onboardingClaim = getOnboardingClaimTokenFromCookieHeader(requestHeaders.get("cookie"));
  const canReadSetupContext =
    canConfigurePrivileged || (!firstUser && (await isOnboardingClaimValidAsync(db, onboardingClaim)));
  const currentStep = normalizeOnboardingStep(state?.step);
  const needsBoardContext = currentStep === "setup" || currentStep === "finish";
  const [defaultGroup, availableBoards] =
    canReadSetupContext && needsBoardContext
      ? await Promise.all([
          db.query.groups.findFirst({
            where: eq(groups.name, everyoneGroup),
            columns: { homeBoardId: true },
          }),
          db.query.boards.findMany({ columns: { id: true, name: true } }),
        ])
      : [undefined, []];
  const homeBoardId = defaultGroup?.homeBoardId;
  const homeBoard = availableBoards.find((board) => board.id === homeBoardId);
  const initialBoard = homeBoard ?? (availableBoards.length === 1 ? availableBoards[0] : null);
  const databaseDriver = dbEnv.DRIVER === "better-sqlite3" ? "sqlite" : "postgresql";
  const { workshopApiUrl, workshopWebUrl } = canReadSetupContext
    ? resolveHomarrUrlConfig({
        homarrWebsiteUrl: env.HOMARR_WEBSITE_URL,
        workshopApiUrl: env.WORKSHOP_API_URL,
        workshopWebUrl: env.WORKSHOP_WEB_URL,
      })
    : { workshopApiUrl: "", workshopWebUrl: "" };
  const baseUrl = extractBaseUrlFromHeaders(requestHeaders);

  return (
    <OnboardingStudio
      environment={{
        version: getPackageVersion(),
        currentStep,
        setupRecovery: parseSetupRecovery(query.setupRecovery),
        databaseDriver,
        externalAuthEnabled: isProviderEnabled("ldap") || isProviderEnabled("oidc"),
        dockerConfigured: canReadSetupContext && dockerEnv.ENABLE_DOCKER,
        kubernetesConfigured: canReadSetupContext && dockerEnv.ENABLE_KUBERNETES,
        workshopApiUrl,
        workshopUrl: workshopWebUrl,
        serverOrigin: baseUrl,
        mcpEndpoint: `${baseUrl}/api/mcp`,
        canConfigurePrivileged,
        hasUsers: Boolean(firstUser),
        initialBoard: initialBoard ?? null,
        availableBoards: availableBoards.map(({ id, name }) => ({ id, name })),
      }}
      sqliteRestore={
        currentStep === "start" && databaseDriver === "sqlite" ? (
          <DatabaseRestoreFlow variant="standalone" />
        ) : undefined
      }
      assistantConfiguration={
        currentStep === "setup" && canConfigurePrivileged ? (
          <AssistantConfiguration refreshAfterSave={false} />
        ) : undefined
      }
    />
  );
}
