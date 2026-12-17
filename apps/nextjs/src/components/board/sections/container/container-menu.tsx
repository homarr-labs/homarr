import type { CSSProperties } from "react";
import { useRef } from "react";
import { Button, Menu } from "@mantine/core";
import { IconArrowsMove, IconCards, IconLayoutKanban, IconPencil, IconTrash } from "@tabler/icons-react";
import combineClasses from "clsx";

import { useEditMode } from "@homarr/boards/edit-mode";
import { showErrorNotification } from "@homarr/notifications";
import { useI18n } from "@homarr/translation/client";
import { InlineConfirmMenuItem } from "@homarr/ui";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { useOpenItemMoveModal } from "../../items/item-move-modal";
import { useDeckActions } from "../deck/deck-card-menu";
import { useContainerActions } from "./container-actions";
import { useOpenContainerEditModal } from "./use-open-container-edit-modal";
import classes from "./container-menu.module.css";

interface ContainerEditBarProps {
  section: ContainerSectionItem;
  placement: "border" | "header";
  depth: number;
}

export const BoardContainerEditBar = ({ section, placement, depth }: ContainerEditBarProps) => {
  const tContainer = useI18n("section.container");
  const tItem = useI18n("item");
  const trigger = useRef<HTMLButtonElement>(null);
  const openEditModal = useOpenContainerEditModal(section, {
    onClose: () => requestAnimationFrame(() => trigger.current?.focus()),
  });
  const { applyChange, addCard } = useDeckActions(section.id);
  const openMoveModal = useOpenItemMoveModal();
  const { removeContainer } = useContainerActions();
  const [isEditMode] = useEditMode();

  if (!isEditMode) return null;

  const label = section.options.title.trim() || tContainer("untitled");
  const { smart } = section.options;
  const restoreDeck = smart && !smart.enabled && smart.states.length > 0;

  return (
    <div
      className={combineClasses(classes.anchor, placement === "header" ? classes.headerAnchor : classes.borderAnchor)}
      style={{ "--container-edit-bar-depth": depth } as CSSProperties}
    >
      <div className={classes.bar} data-board-container-edit-bar data-grid-no-drag>
        {placement === "border" && (
          <div className={classes.name} title={label}>
            <IconLayoutKanban size="var(--mantine-font-size-sm)" stroke={1.75} className={classes.nameIcon} />
            <span className={classes.nameText}>{label}</span>
          </div>
        )}
        <Menu withinPortal position="bottom-end">
          <Menu.Target>
            <Button
              ref={trigger}
              size="compact-xs"
              variant="subtle"
              color="blue"
              leftSection={<IconPencil size="var(--mantine-font-size-xs)" />}
              className={classes.editButton}
              classNames={{ label: classes.editLabel, section: classes.editSection }}
              aria-label={`${tContainer("editBar.edit")}: ${label}`}
            >
              {tContainer("editBar.edit")}
            </Button>
          </Menu.Target>
          <Menu.Dropdown miw={128}>
            <Menu.Item leftSection={<IconPencil size={16} />} onClick={openEditModal}>
              {tItem("action.edit")}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconCards size={16} />}
              onClick={restoreDeck ? () => applyChange({ type: "enable" }) : addCard}
            >
              {tContainer(restoreDeck ? "deck.enable" : "deck.add")}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconArrowsMove size={16} />}
              onClick={() => openMoveModal({ entry: section, sourceSectionId: section.parentSectionId })}
            >
              {tItem("action.moveResize")}
            </Menu.Item>
            <Menu.Divider />
            <InlineConfirmMenuItem
              color="red"
              confirmLabel={tContainer("remove.message")}
              leftSection={<IconTrash size={16} />}
              onConfirm={() => {
                if (!removeContainer({ id: section.id })) {
                  showErrorNotification({ title: tContainer("action.remove"), message: tContainer("remove.blocked") });
                }
              }}
            >
              {tContainer("action.remove")}
            </InlineConfirmMenuItem>
          </Menu.Dropdown>
        </Menu>
      </div>
    </div>
  );
};
