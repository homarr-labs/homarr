import { WidgetDefinition } from "@site/src/types";
import { IconBrandMinecraft } from "@tabler/icons-react";

export const minecraftServerStatusWidget: WidgetDefinition = {
  icon: IconBrandMinecraft,
  name: "Minecraft Server Status",
  description: "Displays the status of a Minecraft server.",
  path: "../../widgets/minecraft-server-status",
  configuration: {
    items: [
      {
        name: "Title",
        description: "Title to show on top. Leave empty to show server address.",
        values: { type: "string" },
        defaultValue: "-",
      },
      {
        name: "Server address",
        description: "Public address of the Minecraft server",
        values: { type: "string" },
        defaultValue: "hypixel.net",
      },
      {
        name: "Bedrock server",
        description: "Wheter the server is a Bedrock server",
        values: { type: "boolean" },
        defaultValue: "no",
      },
      {
        name: "Status provider",
        description: "The public API that checks the server",
        values: { type: "select", options: ["mcsrvstat.us", "MCAPI.TR"] },
        defaultValue: "mcsrvstat.us",
      },
      {
        name: "Show version, latency and MOTD",
        description: "Only with MCAPI.TR. Latency is measured from the provider, not from your network.",
        values: { type: "boolean" },
        defaultValue: "no",
      },
      {
        name: "Show player history",
        description: "Average players over the last 24 hours. Only with MCAPI.TR, for servers it has recorded.",
        values: { type: "boolean" },
        defaultValue: "no",
      },
    ],
  },
};
