import { IconLayoutGrid, IconServerOff } from "@tabler/icons-react";

import { clientApi } from "@homarr/api/client";
import { getWidgetIntegrationConfig } from "@homarr/definitions";

import { createWidgetDefinition } from "../definition";
import { createBeszelMetricOptions, statusOptions } from "../beszel/_shared/options";
import { optionsBuilder } from "../options";
import { flattenBeszelOrderSystems } from "./system-order";
import { SystemOrderAddButton, SystemOrderItem } from "./system-order-input";

export const { definition, componentLoader } = createWidgetDefinition("beszelSystemGrid", {
  icon: IconLayoutGrid,
  queryKey: [["widget", "beszel", "getSystems"]],
  ...getWidgetIntegrationConfig("beszelSystemGrid"),
  createOptions() {
    return optionsBuilder.from(
      (factory) => ({
        statusFilter: factory.select({
          defaultValue: "all",
          options: statusOptions,
        }),
        fahrenheit: factory.switch({
          defaultValue: false,
        }),
        ...createBeszelMetricOptions(() => factory.switch({ defaultValue: true })),
        systemOrder: factory.sortableItemList({
          ItemComponent: SystemOrderItem,
          AddButton: SystemOrderAddButton,
          uniqueIdentifier: (system) => system.rowKey,
          useData: (_rowKeys, integrationIds = []) => {
            const { data, isLoading, error } = clientApi.widget.beszel.getSystems.useQuery(
              { integrationIds },
              { enabled: integrationIds.length > 0 },
            );

            return { data: data ? flattenBeszelOrderSystems(data) : undefined, isLoading, error };
          },
        }),
      }),
      {
        systemOrder: { advanced: true },
      },
    );
  },
  errors: {
    INTERNAL_SERVER_ERROR: {
      icon: IconServerOff,
      message: (t) => t("widget.beszel.error.internalServerError"),
    },
  },
}).withDynamicImport(() => import("./component"));
