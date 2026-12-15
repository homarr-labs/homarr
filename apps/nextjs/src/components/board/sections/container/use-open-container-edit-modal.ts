import { useModalAction } from "@homarr/modals";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { useContainerActions } from "./container-actions";
import { ContainerEditModal, DeckEditModal } from "./container-edit-modal";

interface ContainerEditModalOptions {
  deckOnly?: boolean;
  onClose?: () => void;
}

export const useOpenContainerEditModal = (
  section: ContainerSectionItem,
  { deckOnly, onClose }: ContainerEditModalOptions = {},
) => {
  const { openModal } = useModalAction(deckOnly ? DeckEditModal : ContainerEditModal);
  const { updateContainer } = useContainerActions();
  return () => {
    if (deckOnly && !section.options.smart?.enabled) return;
    openModal(
      {
        sectionId: section.id,
        value: section.options,
        onSuccessfulEdit: (newOptions) => updateContainer({ containerId: section.id, newOptions }),
      },
      {
        onClose,
        title: deckOnly
          ? (t) =>
              `${t("section.container.deck.settings")}: ${section.options.title.trim() || t("section.container.untitled")}`
          : undefined,
      },
    );
  };
};
