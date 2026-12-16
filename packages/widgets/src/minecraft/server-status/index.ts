import { IconBrandMinecraft } from "@tabler/icons-react";
import { z } from "zod/v4";

import { createWidgetDefinition, widgetQueryInputMatches } from "../../definition";
import { optionsBuilder } from "../../options";

const hideMcApiOption = (options: Record<string, unknown>) => options.provider !== "mcapi";

export const { componentLoader, definition } = createWidgetDefinition("minecraftServerStatus", {
  supportsAdvancedFocus: false,
  icon: IconBrandMinecraft,
  queryKeys: [[["widget", "minecraft", "getServerStatus"]], [["widget", "minecraft", "getServerHistory"]]],
  queryMatcher: ({ path, input }, scope) => {
    const server = { domain: scope.options.domain, isBedrockServer: scope.options.isBedrockServer };
    if (path.at(-1) === "getServerHistory") {
      return (
        scope.options.provider === "mcapi" &&
        scope.options.showHistory === true &&
        widgetQueryInputMatches(input, server)
      );
    }
    return widgetQueryInputMatches(input, {
      ...server,
      title: scope.options.title,
      provider: scope.options.provider,
      showDetails: scope.options.showDetails,
      showHistory: scope.options.showHistory,
    });
  },
  refetchInterval: null,
  createOptions() {
    return optionsBuilder.from(
      (factory) => ({
        title: factory.text({ defaultValue: "" }),
        domain: factory.text({ defaultValue: "hypixel.net", validate: z.string().nonempty() }),
        isBedrockServer: factory.switch({ defaultValue: false }),
        provider: factory.select({
          defaultValue: "mcsrvstat",
          withDescription: true,
          options: [
            { value: "mcsrvstat", label: "mcsrvstat.us" },
            { value: "mcapi", label: "MCAPI.TR" },
          ],
        }),
        showDetails: factory.switch({ defaultValue: false, skipContextMenu: hideMcApiOption }),
        showHistory: factory.switch({ defaultValue: false, withDescription: true, skipContextMenu: hideMcApiOption }),
      }),
      {
        // Only MCAPI.TR reports latency and player history.
        showDetails: { shouldHide: hideMcApiOption },
        showHistory: { shouldHide: hideMcApiOption },
      },
    );
  },
}).withDynamicImport(() => import("./component"));
