import type { IntegrationDefinition } from "@site/src/types";

export const freshrssIntegration = {
  name: "FreshRSS",
  description: "A self-hosted RSS and Atom feed aggregator.",
  iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons@master/svg/freshrss.svg",
  path: "../../integrations/freshrss",
} satisfies IntegrationDefinition;
