"use client";

import type { PropsWithChildren } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useMantineTheme } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
  IconAffiliateFilled,
  IconAppsFilled,
  IconLayoutDashboardFilled,
  IconPlus,
  IconUserFilled,
} from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import type { ManagementSectionAccess } from "@homarr/definitions";
import { createDocumentationLink } from "@homarr/definitions";
import { useI18n } from "@homarr/translation/client";

import { TourTargetsProvider } from "~/components/layout/header/tour-target";
import { TourShell } from "./tour-shell";
import type { TourShellStep } from "./tour-shell";
import { TourStepContent } from "./tour-step-content";

export interface ManageTourProviderProps extends PropsWithChildren {
  isAdmin: boolean;
  canCreateBoards: boolean;
  appsAccess: ManagementSectionAccess;
  integrationsAccess: ManagementSectionAccess;
}

const stepRoutes: Record<string, string> = {
  "manage-welcome": "/manage",
  "manage-boards-list": "/manage/boards",
  "manage-boards-create": "/manage/boards",
  "manage-apps-list": "/manage/apps",
  "manage-apps-create": "/manage/apps",
  "manage-integrations-list": "/manage/integrations",
  "manage-integrations-create": "/manage/integrations",
  "manage-users-list": "/manage/users",
  "manage-users-create": "/manage/users",
};

export const ManageTourProvider = ({
  children,
  isAdmin,
  canCreateBoards,
  appsAccess,
  integrationsAccess,
}: ManageTourProviderProps) => {
  const t = useI18n("onboardingTour.manage");
  const { mutate: completeTour } = clientApi.user.completeTour.useMutation();
  const theme = useMantineTheme();
  // Match AppShell's desktop navigation and wait for the client viewport before starting.
  const isDesktop = useMediaQuery(`(min-width: ${theme.breakpoints.sm})`, false);
  const pathname = usePathname();
  const router = useRouter();

  const isManageHome = /^(\/[^/]+)?\/manage\/?$/.test(pathname);
  const isManageSection = /^(\/[^/]+)?\/manage(\/.*)?$/.test(pathname);

  const [tourActive, setTourActive] = useState(false);
  const [tourDismissed, setTourDismissed] = useState(false);
  const started = tourActive && isDesktop && isManageSection;

  useEffect(() => {
    if (!isManageSection) {
      setTourActive(false);
      return;
    }
    if (isDesktop && isManageHome && !tourDismissed) {
      setTourActive(true);
    }
  }, [isDesktop, isManageHome, isManageSection, tourDismissed]);

  const handleEnd = useCallback(() => {
    setTourDismissed(true);
    setTourActive(false);
    completeTour({ tour: "manage" });
    router.push("/manage");
  }, [completeTour, router]);

  const steps = useMemo(() => {
    const allSteps: (TourShellStep & { enabled?: boolean })[] = [
      {
        id: "manage-welcome",
        title: t("welcome.title"),
        content: (
          <TourStepContent
            description={t("welcome.description")}
            documentationHref={createDocumentationLink("/docs/management/boards")}
          />
        ),
      },
      {
        id: "manage-boards-list",
        title: t("boardsList.title"),
        content: (
          <TourStepContent
            description={t("boardsList.description")}
            documentationHref={createDocumentationLink("/docs/management/boards")}
            icon={<IconLayoutDashboardFilled size={18} />}
          />
        ),
      },
      {
        id: "manage-boards-create",
        enabled: canCreateBoards,
        title: t("boardsCreate.title"),
        content: (
          <TourStepContent
            description={t("boardsCreate.description")}
            documentationHref={createDocumentationLink("/docs/management/boards")}
            icon={<IconPlus size={18} />}
          />
        ),
      },
      {
        id: "manage-apps-list",
        enabled: appsAccess.canAccess,
        title: t("appsList.title"),
        content: (
          <TourStepContent
            description={t("appsList.description")}
            documentationHref={createDocumentationLink("/docs/management/apps")}
            icon={<IconAppsFilled size={18} />}
          />
        ),
      },
      {
        id: "manage-apps-create",
        enabled: appsAccess.canCreate,
        title: t("appsCreate.title"),
        content: (
          <TourStepContent
            description={t("appsCreate.description")}
            documentationHref={createDocumentationLink("/docs/management/apps")}
            icon={<IconPlus size={18} />}
          />
        ),
      },
      {
        id: "manage-integrations-list",
        enabled: integrationsAccess.canAccess,
        title: t("integrationsList.title"),
        content: (
          <TourStepContent
            description={t("integrationsList.description")}
            documentationHref={createDocumentationLink("/docs/management/integrations")}
            icon={<IconAffiliateFilled size={18} />}
          />
        ),
      },
      {
        id: "manage-integrations-create",
        enabled: integrationsAccess.canCreate,
        title: t("integrationsCreate.title"),
        content: (
          <TourStepContent
            description={t("integrationsCreate.description")}
            documentationHref={createDocumentationLink("/docs/management/integrations")}
            icon={<IconPlus size={18} />}
          />
        ),
      },
      {
        id: "manage-users-list",
        title: t("usersList.title"),
        enabled: isAdmin,
        position: "bottom",
        withScrollIntoView: false,
        content: (
          <TourStepContent
            description={t("usersList.description")}
            documentationHref={createDocumentationLink("/docs/management/users")}
            icon={<IconUserFilled size={18} />}
          />
        ),
      },
      {
        id: "manage-users-create",
        title: t("usersCreate.title"),
        enabled: isAdmin,
        position: "bottom",
        withScrollIntoView: false,
        content: (
          <TourStepContent
            description={t("usersCreate.description")}
            documentationHref={createDocumentationLink("/docs/management/users")}
            icon={<IconPlus size={18} />}
          />
        ),
      },
    ];

    return allSteps.filter((step) => step.enabled !== false);
  }, [appsAccess, canCreateBoards, integrationsAccess, isAdmin, t]);

  return (
    <TourTargetsProvider enabled={started}>
      <TourShell
        steps={steps}
        started={started}
        onEnd={handleEnd}
        stepRoutes={stepRoutes}
        position={{ base: "bottom", sm: "right" }}
      >
        {children}
      </TourShell>
    </TourTargetsProvider>
  );
};
