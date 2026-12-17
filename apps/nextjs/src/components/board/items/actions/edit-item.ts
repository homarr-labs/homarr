import { replaceEqualDeep } from "@tanstack/react-query";

import type { WidgetEditModalState } from "@homarr/widgets/modals";

import type { Board } from "~/app/[locale]/boards/_types";

export const editItemCallback = (
  itemId: string,
  initialOptions: Record<string, unknown>,
  draft: WidgetEditModalState,
) => {
  const options = replaceEqualDeep(initialOptions, draft.options);
  const changes = Object.fromEntries(Object.entries(options).filter(([key, value]) => value !== initialOptions[key]));

  return (previous: Board): Board => ({
    ...previous,
    items: previous.items.map((item) => {
      if (item.id !== itemId) return item;
      return {
        ...item,
        options: { ...item.options, ...changes },
        advancedOptions: draft.advancedOptions,
        integrationIds: draft.integrationIds,
      };
    }),
  });
};
