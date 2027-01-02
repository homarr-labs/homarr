import { getThemeCustomCss } from "~/theme/branding";
import { pwaPageBackground, pwaViewportThemeColor } from "~/theme/pwa-chrome";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Inter } from "next/font/google";

import "@gfazioli/mantine-onboarding-tour/styles.css";
import "@homarr/notifications/styles.css";
import "@mantine/lightbox/styles.css";
import "@homarr/spotlight/styles.css";
import "@homarr/ui/styles.css";
import "flag-icons/css/flag-icons.min.css";
import "mantine-datatable/styles.css";
import "~/styles/color-scheme.scss";
import "~/styles/scroll-area.scss";
import "~/styles/safe-area.scss";

import { notFound } from "next/navigation";
import { ColorSchemeScript } from "@mantine/core";
import type { DayOfWeek } from "@mantine/dates";
import { NextIntlClientProvider } from "next-intl";

import { env as authEnv } from "@homarr/auth/env";
import { getRscServerSettingsAsync } from "@homarr/api/server-settings-server";
import { getRscAssistantAvailabilityAsync } from "@homarr/api/assistant-availability-server";
import { getRscUserSettingsAsync } from "@homarr/api/user-server";
import { auth } from "@homarr/auth/next";
import { createLogger } from "@homarr/core/infrastructure/logs";
import { ModalProvider } from "@homarr/modals";
import { Notifications } from "@homarr/notifications";
import { SettingsProvider } from "@homarr/settings";
import { SpotlightProvider } from "@homarr/spotlight";
import type { SupportedLanguage } from "@homarr/translation";
import { isLocaleRTL, isLocaleSupported } from "@homarr/translation";
import { getI18n } from "@homarr/translation/server";
import { resolveHomarrUrlConfig } from "@homarr/workshop/schema";

import { AssistantGate } from "~/components/assistant/assistant-gate";
import { getBoardCanvasFittingScript } from "~/components/board/layout/board-canvas-fitting";
import { CrowdinLiveTranslation } from "~/components/layout/crowdin-live-translation";
import { env } from "~/env";
import { ThemePreviewProvider } from "~/components/theme/theme-preview-context";

import { SearchEngineOptimization } from "~/components/layout/search-engine-optimization";
import { ServiceWorkerRegistration } from "~/components/layout/service-worker-registration";
import { ViewportHint } from "~/components/layout/viewport-hint";
import { WhatsNewAutoOpen } from "~/components/layout/whats-new-auto-open";
import { getCurrentColorSchemeAsync } from "~/theme/color-scheme";
import { DayJsLoader } from "./_client-providers/dayjs-loader";
import { JotaiProvider } from "./_client-providers/jotai";
import { CustomMantineProvider } from "./_client-providers/mantine";
import { AuthProvider } from "./_client-providers/session";
import { TRPCReactProvider } from "./_client-providers/trpc";
import { composeWrappers } from "./compose";

const fontSans = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
});
const fontGeist = Geist({ subsets: ["latin"], variable: "--font-geist", preload: false });
const fontGeistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", preload: false });

const logger = createLogger({ module: "rootLayout" });

export const generateMetadata = async (): Promise<Metadata> => {
  const [serverSettings, colorScheme, t] = await Promise.all([
    getRscServerSettingsAsync(),
    getCurrentColorSchemeAsync(),
    getI18n("metadata"),
  ]);
  const { appName, faviconImageUrl, logoImageUrl } = serverSettings.branding;
  const logo = logoImageUrl ?? "/logo/logo.png";
  const favicon = faviconImageUrl ?? logo;
  const description = t("description");

  return {
    title: {
      default: appName,
      template: `%s • ${appName}`,
    },
    description,
    openGraph: {
      title: t("dashboardTitle", { appName }),
      description,
      url: env.HOMARR_WEBSITE_URL,
      siteName: appName,
    },
    icons: {
      icon: favicon,
      apple: logo,
    },
    appleWebApp: {
      title: appName,
      capable: true,
      startupImage: { url: logo },
      statusBarStyle: colorScheme === "dark" ? "black-translucent" : "default",
    },
  };
};

export const generateViewport = async (): Promise<Viewport> => {
  const colorScheme = await getCurrentColorSchemeAsync();
  // A fixed app scheme must win over the system preference, or the chrome would not match the page background.
  const themeColor = colorScheme === "auto" ? [...pwaViewportThemeColor] : pwaPageBackground[colorScheme];
  // Let the browser paint the right canvas while the page stylesheets are still loading.
  return { themeColor, colorScheme: colorScheme === "auto" ? "light dark" : colorScheme, viewportFit: "cover" };
};

export default async function Layout(props: {
  children: React.ReactNode;
  params: Promise<{ locale: SupportedLanguage }>;
}) {
  const { locale } = await props.params;
  if (!isLocaleSupported(locale)) {
    notFound();
  }

  const sessionPromise = auth();
  const serverSettingsPromise = getRscServerSettingsAsync();
  const assistantAvailabilityPromise = sessionPromise.then(async (session) => {
    if (!session) return "unauthenticated" as const;

    try {
      const enabled = await getRscAssistantAvailabilityAsync();
      return enabled ? ("enabled" as const) : ("unconfigured" as const);
    } catch {
      return "error" as const;
    }
  });
  const userPromise = sessionPromise.then((session) =>
    session
      ? getRscUserSettingsAsync(session.user.id).catch((error: unknown) => {
          logger.error(new Error("Failed to load the authenticated user in the root layout", { cause: error }));
          return null;
        })
      : null,
  );
  const [session, user, serverSettings, colorScheme, assistantAvailability] = await Promise.all([
    sessionPromise,
    userPromise,
    serverSettingsPromise,
    getCurrentColorSchemeAsync(),
    assistantAvailabilityPromise,
  ]);
  const direction = isLocaleRTL(locale) ? "rtl" : "ltr";
  const publicUrls = resolveHomarrUrlConfig({
    homarrWebsiteUrl: env.HOMARR_WEBSITE_URL,
    workshopApiUrl: env.WORKSHOP_API_URL,
    workshopWebUrl: env.WORKSHOP_WEB_URL,
  });

  const StackedProvider = composeWrappers([
    (innerProps) => {
      return <AuthProvider session={session} logoutUrl={authEnv.AUTH_LOGOUT_REDIRECT_URL} {...innerProps} />;
    },
    (innerProps) => (
      <SettingsProvider
        user={
          user
            ? {
                ...user,
                // Convert type, because output schema is not smart enough to infer $type from drizzle
                firstDayOfWeek: user.firstDayOfWeek as DayOfWeek,
              }
            : null
        }
        serverSettings={{
          board: {
            homeBoardId: serverSettings.board.homeBoardId,
            mobileHomeBoardId: serverSettings.board.mobileHomeBoardId,
            enableStatusByDefault: serverSettings.board.enableStatusByDefault,
            forceDisableStatus: serverSettings.board.forceDisableStatus,
          },
          search: { defaultSearchEngineId: serverSettings.search.defaultSearchEngineId },
          user: { enableGravatar: serverSettings.user.enableGravatar },
          branding: serverSettings.branding,
        }}
        {...innerProps}
      />
    ),
    (innerProps) => <JotaiProvider {...innerProps} />,
    (innerProps) => <TRPCReactProvider demoReadOnly={env.DEMO_MODE && env.DEMO_READ_ONLY} {...innerProps} />,
    (innerProps) => <DayJsLoader {...innerProps} />,
    (innerProps) => <NextIntlClientProvider {...innerProps} />,
    (innerProps) => <ThemePreviewProvider {...innerProps} />,
    (innerProps) => (
      <CustomMantineProvider {...innerProps} defaultColorScheme={colorScheme} branding={serverSettings.branding} />
    ),
    (innerProps) => <ModalProvider {...innerProps} />,
    (innerProps) => <SpotlightProvider {...innerProps} />,
    (innerProps) => (
      <AssistantGate availability={session ? assistantAvailability : "unauthenticated"} {...innerProps} />
    ),
  ]);

  return (
    <html
      lang={locale}
      dir={direction}
      className={[fontSans.variable, fontGeist.variable, fontGeistMono.variable].join(" ")}
      style={{
        backgroundColor:
          colorScheme === "dark"
            ? pwaPageBackground.dark
            : colorScheme === "auto"
              ? undefined
              : pwaPageBackground.light,
      }}
      suppressHydrationWarning
    >
      <head>
        <ColorSchemeScript defaultColorScheme={colorScheme} />
        <script id="homarr-board-canvas-fitting" dangerouslySetInnerHTML={{ __html: getBoardCanvasFittingScript() }} />
        <meta name="homarr-website-url" content={publicUrls.homarrWebsiteUrl} />
        {session ? (
          <>
            <meta name="homarr-workshop-api-url" content={publicUrls.workshopApiUrl} />
            <meta name="homarr-workshop-web-url" content={publicUrls.workshopWebUrl} />
          </>
        ) : null}
        <SearchEngineOptimization />
        <CrowdinLiveTranslation locale={locale} />
        <style data-homarr-global-custom-css>{getThemeCustomCss(serverSettings.branding)}</style>
      </head>
      <body suppressHydrationWarning>
        <ViewportHint />
        <StackedProvider>
          <Notifications pauseResetOnHover="notification" />
          <ServiceWorkerRegistration />
          <WhatsNewAutoOpen />
          {props.children}
        </StackedProvider>
      </body>
    </html>
  );
}
