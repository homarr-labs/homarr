import { useModalAction } from "@homarr/modals";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { useContainerActions } from "./container-actions";
import { ContainerEditModal } from "./container-edit-modal";

export const useOpenContainerEditModal = (section: ContainerSectionItem) => {
  const { openModal } = useModalAction(ContainerEditModal);
  const { updateContainer } = useContainerActions();
  return () =>
    openModal({
      sectionId: section.id,
      value: section.options,
      onSuccessfulEdit: (newOptions) => updateContainer({ containerId: section.id, newOptions }),
    });
};
