import { IconBrandDocker, IconServerOff } from "@tabler/icons-react";
import { z } from "zod/v4";

import type { RouterOutputs } from "@homarr/api";
import { clientApi } from "@homarr/api/client";
import { invariantTechnicalLabels } from "@homarr/definitions";

import { createWidgetDefinition } from "../definition";
import { optionsBuilder } from "../options";
import { createWidgetRefreshIntervalOptions } from "../refresh-interval";

const columnsList = [
  "name",
  "state",
  "health",
  "cpuUsage",
  "memoryUsage",
] as const satisfies (keyof RouterOutputs["docker"]["getContainers"]["containers"][number])[];

const compactColumns = ["name", "state", "host", "cpuUsage", "memoryUsage", "actions"] as const;
const allColumnsList = [...compactColumns, "health"] as const;

const columnTranslationKeyMap = {
  name: "common.field.name",
  state: "common.field.state",
  health: "docker.field.health.label",
  host: "docker.field.host.label",
  memoryUsage: "docker.field.stats.memory.label",
  actions: "common.field.actions",
} as const satisfies Record<Exclude<(typeof allColumnsList)[number], "cpuUsage">, string>;

export const { definition, componentLoader } = createWidgetDefinition("dockerContainers", {
  icon: IconBrandDocker,
  supportsAdvancedFocus: true,
  queryKey: [["docker", "getContainers"]],
  refetchInterval: 30,
  createOptions() {
    return optionsBuilder.from(
      (factory) => ({
        ...createWidgetRefreshIntervalOptions(30),
        endpointIds: factory.dynamicMultiSelect({
          defaultValue: [],
          maxValues: 100,
          withDescription: true,
          useOptions: () => {
            const { data = [], isPending, isError } = clientApi.docker.getEndpoints.useQuery();
            return {
              data: data.map((endpoint) => ({ value: endpoint.id, label: endpoint.name })),
              isPending,
              isError,
            };
          },
        }),
        columns: factory.multiSelect({
          defaultValue: [...compactColumns],
          options: allColumnsList.map((value) => ({
            value,
            label: (t) => {
              if (value === "cpuUsage") return invariantTechnicalLabels.cpu;
              return t(columnTranslationKeyMap[value]);
            },
          })),
          searchable: true,
        }),
        enableRowSorting: factory.switch({
          defaultValue: false,
        }),
        defaultSort: factory.select({
          defaultValue: "name",
          options: columnsList.map((value) => ({
            value,
            label: (t) => {
              if (value === "name" || value === "state" || value === "health") return t(columnTranslationKeyMap[value]);
              return t(`widget.dockerContainers.option.defaultSort.option.${value}`);
            },
          })),
        }),
        descendingDefaultSort: factory.switch({
          defaultValue: false,
        }),
        containerFilter: factory.multiText({
          defaultValue: [] as string[],
          validate: z.string(),
        }),
        filterIsWhitelist: factory.switch({
          defaultValue: false,
        }),
        filterCaseSensitive: factory.switch({
          defaultValue: true,
        }),
        filterAllowWildcards: factory.switch({
          defaultValue: false,
          withDescription: true,
        }),
        columnOrder: factory.text({ defaultValue: "" }),
        columnWidths: factory.text({ defaultValue: "" }),
      }),
      {
        columnOrder: { shouldHide: () => true },
        columnWidths: { shouldHide: () => true },
      },
    );
  },
  errors: {
    INTERNAL_SERVER_ERROR: {
      icon: IconServerOff,
      message: (t) => t("widget.dockerContainers.error.internalServerError"),
    },
  },
}).withDynamicImport(() => import("./component"));
