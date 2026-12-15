import { useCallback } from "react";

import { useActiveBoardTabId } from "@homarr/boards/tabs";
import { useUpdateBoard } from "@homarr/boards/updater";
import type { ContainerSectionOptions } from "@homarr/validation/shared";

import { addContainerCallback } from "./actions/add-container";
import type { RemoveContainerInput } from "./actions/remove-container";
import { removeContainerCallback } from "./actions/remove-container";

interface UpdateContainerOptions {
  containerId: string;
  newOptions: ContainerSectionOptions;
}

export const useContainerActions = () => {
  const { updateBoard } = useUpdateBoard();
  const activeTabId = useActiveBoardTabId();

  const addContainer = useCallback(() => {
    updateBoard(addContainerCallback(activeTabId));
  }, [activeTabId, updateBoard]);

  const updateContainer = useCallback(
    ({ containerId, newOptions }: UpdateContainerOptions) => {
      updateBoard((previous) => ({
        ...previous,
        sections: previous.sections.map((item) =>
          item.id !== containerId || item.kind !== "container" ? item : { ...item, options: newOptions },
        ),
      }));
    },
    [updateBoard],
  );

  const removeContainer = useCallback(
    (input: RemoveContainerInput) => {
      const updated = updateBoard(removeContainerCallback(input));
      return updated && !updated.sections.some((section) => section.id === input.id);
    },
    [updateBoard],
  );

  return { addContainer, updateContainer, removeContainer };
};
