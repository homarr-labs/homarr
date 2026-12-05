"use client";

import type { ReactElement, ReactNode } from "react";
import { ActionIcon, Menu, Text, TextInput } from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconDots,
  IconPencil,
  IconPlus,
  IconSettings,
  IconTrash,
} from "@tabler/icons-react";
import { z } from "zod/v4";

import type { ContainerDeck, DeckChange } from "@homarr/boards/deck";
import { updateContainerDeck } from "@homarr/boards/deck";
import { useUpdateBoard } from "@homarr/boards/updater";
import { createId } from "@homarr/common";
import { useZodForm } from "@homarr/form";
import { createModal, ModalFormFooter, useModalAction } from "@homarr/modals";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { zoomCompensatedSize } from "@homarr/ui";
import { deckCardSchema } from "@homarr/validation/container-deck";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { useOpenContainerEditModal } from "../container/use-open-container-edit-modal";
import { selectDeckCard } from "./deck-card-selection";
import { useDeckCardTitle } from "./use-deck-card-title";

export const useDeckChange = (sectionId: string) => {
  const { updateBoard } = useUpdateBoard();
  const t = useI18n("section.container.deck.error");
  return (change: Exclude<DeckChange, { type: "assign" }>) => {
    let accepted = false;
    updateBoard((previous) => {
      const next = updateContainerDeck(previous, sectionId, change);
      accepted = next !== previous;
      return next;
    });
    if (!accepted) showErrorNotification({ title: t("title"), message: t(change.type) });
    return accepted;
  };
};

export const useAddDeckCard = (sectionId: string) => {
  const applyChange = useDeckChange(sectionId);
  return () => {
    const card = { id: createId(), title: "" };
    if (applyChange({ type: "add", card, firstCard: { id: createId(), title: "" } }))
      selectDeckCard(sectionId, card.id);
  };
};

const renameSchema = z.object({ title: deckCardSchema.shape.title });

const DeckCardRenameModal = createModal<{ title: string; onRename: (title: string) => void }>(
  ({ actions, innerProps }) => {
    const t = useI18n("section.container.deck");
    const form = useZodForm(renameSchema, { initialValues: { title: innerProps.title } });
    return (
      <form
        onSubmit={form.onSubmit(({ title }) => {
          innerProps.onRename(title);
          actions.closeModal();
        })}
      >
        <TextInput label={t("field.title")} data-autofocus {...form.getInputProps("title")} />
        <ModalFormFooter onCancel={actions.closeModal} />
      </form>
    );
  },
).withOptions({
  defaultTitle(t) {
    return t("section.container.deck.rename");
  },
});

interface DeckCardMenuProps {
  section: ContainerSectionItem;
  deck: ContainerDeck;
  cardIndex: number;
  label: string;
  target?: ReactElement;
  children?: ReactNode;
}

export const DeckCardMenu = ({ section, deck, cardIndex, label, target, children }: DeckCardMenuProps) => {
  const t = useI18n("section.container.deck");
  const getTitle = useDeckCardTitle();
  const applyChange = useDeckChange(section.id);
  const addCard = useAddDeckCard(section.id);
  const openEditModal = useOpenContainerEditModal(section);
  const { openModal: openRenameModal } = useModalAction(DeckCardRenameModal);
  const card = deck.cards[cardIndex];
  if (!card) return null;
  const isLastCard = deck.cards.length === 1;
  const isRemoveBlocked = !isLastCard && card.itemIds.length > 0;
  const neighbour = deck.cards[cardIndex - 1] ?? deck.cards[cardIndex + 1];
  const reorder = (toIndex: number) => {
    if (applyChange({ type: "reorder", cardId: card.id, toIndex })) selectDeckCard(section.id, card.id);
  };

  return (
    <Menu withinPortal position="top-end">
      <Menu.Target>
        {target ?? (
          <ActionIcon
            size="var(--deck-control-size)"
            variant="subtle"
            color="gray"
            aria-label={t("menu", { name: label, title: getTitle(card, cardIndex) })}
          >
            <IconDots style={zoomCompensatedSize(16)} />
          </ActionIcon>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        {children}
        {children && <Menu.Divider />}
        <Menu.Item leftSection={<IconPlus size={16} />} onClick={addCard}>
          {t("add")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconPencil size={16} />}
          onClick={() =>
            openRenameModal({
              title: card.title,
              onRename: (title) => applyChange({ type: "rename", cardId: card.id, title }),
            })
          }
        >
          {t("rename")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconArrowUp size={16} />}
          disabled={cardIndex === 0}
          onClick={() => reorder(cardIndex - 1)}
        >
          {t("moveEarlier")}
        </Menu.Item>
        <Menu.Item
          leftSection={<IconArrowDown size={16} />}
          disabled={cardIndex === deck.cards.length - 1}
          onClick={() => reorder(cardIndex + 1)}
        >
          {t("moveLater")}
        </Menu.Item>
        <Menu.Item leftSection={<IconSettings size={16} />} onClick={openEditModal}>
          {t("settings")}
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item
          color="red"
          leftSection={<IconTrash size={16} />}
          disabled={isRemoveBlocked}
          aria-describedby={isRemoveBlocked ? `deck-remove-reason-${card.id}` : undefined}
          onClick={() => {
            if (applyChange({ type: "remove", cardId: card.id }) && neighbour) selectDeckCard(section.id, neighbour.id);
          }}
        >
          {isLastCard ? t("turnOff") : t("remove")}
        </Menu.Item>
        {isRemoveBlocked && (
          <Text id={`deck-remove-reason-${card.id}`} size="xs" c="dimmed" px="sm" pb={4} maw={240}>
            {t("removeBlocked")}
          </Text>
        )}
      </Menu.Dropdown>
    </Menu>
  );
};
