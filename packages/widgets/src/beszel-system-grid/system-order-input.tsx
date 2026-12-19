"use client";

import { cloneElement, isValidElement, useMemo } from "react";
import type { ButtonHTMLAttributes } from "react";
import { Badge, Button, Group, Loader, Stack, Text } from "@mantine/core";

import { clientApi } from "@homarr/api/client";
import { useI18n } from "@homarr/translation/client";

import { statusColorMap } from "../beszel/_shared/colors";
import { useFormContext } from "../_inputs/form";
import type { SortableItemListInput } from "../options";
import { flattenBeszelOrderSystems } from "./system-order";
import type { BeszelSystemOrderItem } from "./system-order";

type BeszelSystemOrderInput = SortableItemListInput<BeszelSystemOrderItem, string>;

const useBeszelOrderSystems = () => {
  const form = useFormContext();
  const integrationIds = form.values.integrationIds;
  const { data, isLoading } = clientApi.widget.beszel.getSystems.useQuery(
    { integrationIds },
    { enabled: integrationIds.length > 0 },
  );

  return useMemo(() => ({ systems: data ? flattenBeszelOrderSystems(data) : [], isLoading }), [data, isLoading]);
};

export const SystemOrderItem: BeszelSystemOrderInput["ItemComponent"] = ({ item, handle, rootAttributes }) => {
  const t = useI18n("widget.beszelSystemGrid");
  let dragHandle = handle;
  if (isValidElement<ButtonHTMLAttributes<HTMLButtonElement>>(handle)) {
    dragHandle = cloneElement(handle, {
      ...rootAttributes,
      "aria-label": t("option.systemOrder.reorder", { name: item.name }),
    });
  }

  return (
    <Group gap="xs" wrap="nowrap">
      {dragHandle}
      <Badge variant="dot" color={statusColorMap[item.status]} size="sm">
        {item.name}
      </Badge>
    </Group>
  );
};

export const SystemOrderAddButton: BeszelSystemOrderInput["AddButton"] = ({ values }) => {
  const t = useI18n("widget.beszelSystemGrid");
  const form = useFormContext();
  const { systems, isLoading } = useBeszelOrderSystems();
  const isAutomatic = values.length === 0;

  if (!isAutomatic) {
    return (
      <Button
        variant="subtle"
        color="gray"
        size="compact-sm"
        w="fit-content"
        onClick={() => form.setFieldValue("options.systemOrder", [])}
      >
        {t("option.systemOrder.reset")}
      </Button>
    );
  }

  if (isLoading) {
    return <Loader size="xs" type="points" />;
  }

  if (systems.length === 0) {
    return (
      <Text size="xs" c="dimmed">
        {t("option.systemOrder.noSystems")}
      </Text>
    );
  }

  return (
    <Stack gap="xs">
      <Text size="xs" c="dimmed">
        {t("option.systemOrder.automatic", { count: systems.length })}
      </Text>
      <Button
        variant="default"
        size="compact-sm"
        w="fit-content"
        onClick={() =>
          form.setFieldValue(
            "options.systemOrder",
            systems.map((system) => system.rowKey),
          )
        }
      >
        {t("option.systemOrder.customize")}
      </Button>
    </Stack>
  );
};
