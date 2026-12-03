import type { CSSProperties } from "react";
import { useState } from "react";
import { ActionIcon, Button, Menu, TextInput } from "@mantine/core";
import { IconArrowsMove, IconDotsVertical, IconLayoutKanban, IconPencil, IconTrash } from "@tabler/icons-react";
import combineClasses from "clsx";

import { useEditMode } from "@homarr/boards/edit-mode";
import { createModal, ModalFormFooter, modalSizeForm, useModalAction } from "@homarr/modals";
import { useI18n } from "@homarr/translation/client";
import { InlineConfirmMenuItem } from "@homarr/ui";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { useOpenItemMoveModal } from "../../items/item-move-modal";
import { useContainerActions } from "./container-actions";
import { ContainerEditModal } from "./container-edit-modal";
import { AddContainerTabButton } from "./container-tabs";
import classes from "./container-menu.module.css";

interface ContainerEditBarProps {
  section: ContainerSectionItem;
  placement: "border" | "header" | "tabs";
  depth: number;
  onAddTab?: () => void;
  canAddTab?: boolean;
  activeTab?: {
    title: string;
    onRename: (title: string) => void;
    onRemove: () => void;
    canRemove: boolean;
  };
}

export const BoardContainerEditBar = ({
  section,
  placement,
  depth,
  onAddTab,
  canAddTab,
  activeTab,
}: ContainerEditBarProps) => {
  const tContainer = useI18n("section.container");
  const tItem = useI18n("item");
  const { openModal } = useModalAction(ContainerEditModal);
  const { openModal: openRenameModal } = useModalAction(RenameContainerTabModal);
  const openMoveModal = useOpenItemMoveModal();
  const { updateContainer, removeContainer } = useContainerActions();
  const [isEditMode] = useEditMode();

  if (!isEditMode) return null;

  const label = section.options.title.trim() || tContainer("untitled");

  const openEditModal = () => {
    openModal({
      sectionId: section.id,
      value: section.options,
      onSuccessfulEdit: (newOptions) => updateContainer({ containerId: section.id, newOptions }),
    });
  };

  const menu = (
    <Menu withinPortal position="bottom-end">
      <Menu.Target>
        {placement === "tabs" ? (
          <ActionIcon variant="subtle" radius="xl" color="gray" aria-label={`${tContainer("editBar.edit")}: ${label}`}>
            <IconDotsVertical size={16} aria-hidden="true" />
          </ActionIcon>
        ) : (
          <Button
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
        )}
      </Menu.Target>
      <Menu.Dropdown miw={128}>
        {activeTab && (
          <>
            <Menu.Item
              leftSection={<IconPencil size={16} />}
              onClick={() => openRenameModal({ title: activeTab.title, onRename: activeTab.onRename })}
            >
              {tContainer("tabs.rename")}
            </Menu.Item>
            {activeTab.canRemove && (
              <Menu.Item leftSection={<IconTrash size={16} />} onClick={activeTab.onRemove}>
                {tContainer("tabs.remove")}
              </Menu.Item>
            )}
            <Menu.Divider />
          </>
        )}
        <Menu.Item leftSection={<IconPencil size={16} />} onClick={openEditModal}>
          {tItem("action.edit")}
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
          onConfirm={() => removeContainer({ id: section.id })}
        >
          {tContainer("action.remove")}
        </InlineConfirmMenuItem>
      </Menu.Dropdown>
    </Menu>
  );

  if (placement === "tabs") return menu;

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
        {onAddTab && <AddContainerTabButton label={label} onClick={onAddTab} disabled={!canAddTab} />}
        {menu}
      </div>
    </div>
  );
};

const RenameContainerTabModal = createModal<{ title: string; onRename: (title: string) => void }>(
  ({ actions, innerProps }) => {
    const t = useI18n("section.container.tabs");
    const [title, setTitle] = useState(innerProps.title);

    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) return;
          innerProps.onRename(title.trim());
          actions.closeModal();
        }}
      >
        <TextInput
          label={t("name")}
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          maxLength={64}
          required
          data-autofocus
        />
        <ModalFormFooter onCancel={actions.closeModal} />
      </form>
    );
  },
).withOptions({
  defaultTitle: (t) => t("section.container.tabs.rename"),
  size: modalSizeForm,
});
