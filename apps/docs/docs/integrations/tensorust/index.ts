import type { IntegrationDefinition } from "@site/src/types";

export const tensorustIntegration = {
  name: "Tensorust for Instagram",
  description: "Monitor a public Instagram profile with the Tensorust public post sample.",
  iconUrl: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons@master/svg/instagram.svg",
  path: "../../integrations/tensorust",
} satisfies IntegrationDefinition;
