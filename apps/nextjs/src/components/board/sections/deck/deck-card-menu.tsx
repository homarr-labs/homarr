"use client";

import type { ReactNode } from "react";
import { useRef } from "react";
import { ActionIcon, Menu, Stack, Text, TextInput } from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconDots,
  IconLayoutGridAdd,
  IconPencil,
  IconPlus,
  IconSettings,
  IconTrash,
} from "@tabler/icons-react";
import { z } from "zod/v4";

import type { ContainerDeck, DeckChange } from "@homarr/boards/deck";
import { getDestinationKey, updateContainerDeck } from "@homarr/boards/deck";
import { useRequiredBoard } from "@homarr/boards/context";
import { useUpdateBoard } from "@homarr/boards/updater";
import { createId } from "@homarr/common";
import { useZodForm } from "@homarr/form";
import { createModal, ModalFormFooter, useModalAction } from "@homarr/modals";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { InlineConfirmMenuItem, zoomCompensatedSize } from "@homarr/ui";
import { deckCardSchema } from "@homarr/validation/container-deck";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { ItemSelectModal } from "../../items/item-select-modal";
import { useOpenContainerEditModal } from "../container/use-open-container-edit-modal";
import { selectDeckCard } from "./deck-card-selection";
import { useDeckCardTitle } from "./use-deck-card-title";
import classes from "./deck.module.css";

const useDeckChange = (sectionId: string) => {
  const { updateBoard } = useUpdateBoard();
  const t = useI18n("section.container.deck.error");
  return (change: Exclude<DeckChange, { type: "assign" | "restore" }>) => {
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

const DeckCardRenameModal = createModal<{ title: string; fallback: string; onRename: (title: string) => boolean }>(
  ({ actions, innerProps }) => {
    const t = useI18n("section.container.deck");
    const form = useZodForm(renameSchema, { initialValues: { title: innerProps.title } });
    return (
      <form
        onSubmit={form.onSubmit(({ title }) => {
          if (innerProps.onRename(title)) actions.closeModal();
        })}
      >
        <Stack>
          <TextInput
            label={t("field.title")}
            data-autofocus
            placeholder={innerProps.fallback}
            description={t("renameHint", { title: innerProps.fallback })}
            {...form.getInputProps("title")}
          />
          <ModalFormFooter onCancel={actions.closeModal} />
        </Stack>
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
  children?: ReactNode;
}

export const DeckCardMenu = ({ section, deck, cardIndex, label, children }: DeckCardMenuProps) => {
  const t = useI18n("section.container.deck");
  const tBoard = useI18n("board.emptyState");
  const board = useRequiredBoard();
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = () => requestAnimationFrame(() => trigger.current?.focus());
  const getTitle = useDeckCardTitle();
  const applyChange = useDeckChange(section.id);
  const addCard = useAddDeckCard(section.id);
  const openEditModal = useOpenContainerEditModal(section, { deckOnly: true, onClose: restoreFocus });
  const { openModal: openRenameModal } = useModalAction(DeckCardRenameModal);
  const { openModal: openItemSelectModal } = useModalAction(ItemSelectModal);
  const card = deck.cards[cardIndex];
  if (!card) return null;
  const title = getTitle(card, cardIndex);
  const currentCard = t("currentCard", { title, index: String(cardIndex + 1), count: String(deck.cards.length) });
  const isLastCard = deck.cards.length === 1;
  const isRemoveBlocked = !isLastCard && card.itemIds.length > 0;
  const neighbour = deck.cards[cardIndex - 1] ?? deck.cards[cardIndex + 1];
  const reorder = (toIndex: number) => {
    if (applyChange({ type: "reorder", cardId: card.id, toIndex })) selectDeckCard(section.id, card.id);
  };

  return (
    <Menu withinPortal position="top-end" withInitialFocusPlaceholder={false}>
      <Menu.Target>
        <ActionIcon
          ref={trigger}
          className={classes.control}
          size="var(--deck-control-size)"
          variant="subtle"
          color="gray"
          aria-label={t("menu", { name: label, title })}
        >
          <IconDots style={zoomCompensatedSize(16)} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown className={classes.dropdown}>
        <Menu.Label c="var(--mantine-color-text)">{t("target", { container: label, card: currentCard })}</Menu.Label>
        <Menu.Item
          data-autofocus
          leftSection={<IconLayoutGridAdd size={16} />}
          onClick={() =>
            openItemSelectModal(
              {
                boardId: board.id,
                initialDeckTarget: getDestinationKey({ sectionId: section.id, cardId: card.id }),
              },
              { onClose: restoreFocus },
            )
          }
        >
          {tBoard("addWidget")}
        </Menu.Item>
        <Menu.Item leftSection={<IconPlus size={16} />} onClick={addCard}>
          {t("add")}
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item
          leftSection={<IconPencil size={16} />}
          onClick={() =>
            openRenameModal(
              {
                title: card.title,
                fallback: getTitle({ title: "" }, cardIndex),
                onRename: (newTitle) => applyChange({ type: "rename", cardId: card.id, title: newTitle }),
              },
              { title: `${t("rename")}: ${title}`, onClose: restoreFocus },
            )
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
        <InlineConfirmMenuItem
          key={card.id}
          color="red"
          leftSection={<IconTrash size={16} />}
          disabled={isRemoveBlocked}
          aria-describedby={isRemoveBlocked ? `deck-remove-reason-${card.id}` : undefined}
          confirmLabel={isLastCard ? t("confirmTurnOff", { name: label }) : t("confirmRemove", { title })}
          onConfirm={() => {
            if (applyChange({ type: "remove", cardId: card.id }) && neighbour) selectDeckCard(section.id, neighbour.id);
          }}
        >
          {isLastCard ? t("turnOff") : t("remove")}
        </InlineConfirmMenuItem>
        {isRemoveBlocked && (
          <Text id={`deck-remove-reason-${card.id}`} size="xs" px="sm" pb={4}>
            {t("removeBlocked")}
          </Text>
        )}
        {children && <Menu.Divider />}
        {children}
      </Menu.Dropdown>
    </Menu>
  );
};
