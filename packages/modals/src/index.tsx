"use client";

import type { PropsWithChildren } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useState } from "react";
import { getDefaultZIndex, Modal } from "@mantine/core";
import { randomId } from "@mantine/hooks";

import type { stringOrTranslation } from "@homarr/translation";
import { translateIfNecessary } from "@homarr/translation";
import { useI18n } from "@homarr/translation/client";

import type { ConfirmModalProps } from "./confirm-modal";
import { ConfirmModal } from "./confirm-modal";
import type { ModalsState, ModalStateWithReference } from "./reducer";
import { modalReducer } from "./reducer";
import type { inferInnerProps, ModalDefinition } from "./type";
import presentationClasses from "./modal-presentation.module.css";
import { getModalPresentationClassNames } from "./modal-presentation";

interface ModalContextProps {
  isModalOpen: boolean;
  openModalInner: <TModal extends ModalDefinition>(props: {
    modal: TModal;
    innerProps: inferInnerProps<TModal>;
    options: OpenModalOptions;
  }) => void;
  closeModal: (id: string) => void;
}

export const ModalContext = createContext<ModalContextProps | null>(null);

export const ModalProvider = ({ children }: PropsWithChildren) => {
  const [state, dispatch] = useReducer(modalReducer, {
    modals: [],
    current: null,
  });

  const closeModal = useCallback(
    (id: string, canceled?: boolean) => {
      dispatch({ type: "CLOSE", modalId: id, canceled });
    },
    [dispatch],
  );

  const openModalInner: ModalContextProps["openModalInner"] = useCallback(
    ({ modal, innerProps, options }) => {
      const id = randomId();
      const { title, ...rest } = options;
      dispatch({
        type: "OPEN",
        modal: {
          id,
          modal,
          props: {
            ...modal.options,
            ...rest,
            defaultTitle: title ?? modal.options.defaultTitle,
            innerProps,
          },
        },
      });
      return id;
    },
    [dispatch],
  );

  const handleCloseModal = useCallback(() => state.current && closeModal(state.current.id), [closeModal, state]);

  const activeModals = state.modals.filter((modal) => modal.id === state.current?.id || modal.props.keepMounted);
  const isModalOpen = state.modals.length > 0;
  const contextValue = useMemo(
    () => ({ openModalInner, closeModal, isModalOpen }),
    [openModalInner, closeModal, isModalOpen],
  );

  return (
    <ModalContext.Provider value={contextValue}>
      {activeModals.map((modal) => (
        <ActiveModal key={modal.id} modal={modal} state={state} handleCloseModal={handleCloseModal} />
      ))}

      {children}
    </ModalContext.Provider>
  );
};

interface ActiveModalProps {
  modal: ModalStateWithReference;
  state: ModalsState;
  handleCloseModal: () => void;
}

const ActiveModal = ({ modal, state, handleCloseModal }: ActiveModalProps) => {
  const t = useI18n();

  // The below code is used to animate the modal when it opens (using the transition)
  // It is necessary as transition is not working when the modal is directly mounted and run
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    setTimeout(() => setOpened(true), 0);
  }, []);

  const { defaultTitle: _ignored, presentation, styles: customStyles, ...otherModalProps } = modal.reference.modalProps;
  const presentationClassNames = getModalPresentationClassNames(presentation, {
    inner: presentationClasses.inspectorInner,
    content: presentationClasses.inspectorContent,
  });

  const active = modal.id === state.current?.id;
  const handleClose = useCallback(() => {
    if (!active) return;
    const canClose = modal.reference.onCloseRequest ? modal.reference.onCloseRequest() : true;
    if (canClose) {
      handleCloseModal();
    }
  }, [active, handleCloseModal, modal.reference]);

  return (
    <Modal
      key={modal.id}
      zIndex={getDefaultZIndex("modal") + 1}
      style={{
        userSelect: modal.id === state.current?.id ? undefined : "none",
      }}
      styles={(theme, props, stylesContext) => {
        let resolvedStyles = customStyles;
        if (typeof resolvedStyles === "function") {
          resolvedStyles = resolvedStyles(theme, props, stylesContext);
        }
        return {
          ...resolvedStyles,
          title: {
            ...resolvedStyles?.title,
            fontSize: "1.25rem",
            fontWeight: 500,
          },
          inner: {
            ...resolvedStyles?.inner,
            display: modal.id === state.current?.id ? resolvedStyles?.inner?.display : "none",
          },
        };
      }}
      classNames={presentationClassNames}
      attributes={{ header: { role: "presentation" } }}
      closeButtonProps={{ "aria-label": t("common.action.close") }}
      {...otherModalProps}
      trapFocus={active && (otherModalProps.trapFocus ?? true)}
      closeOnEscape={active ? otherModalProps.closeOnEscape : false}
      title={translateIfNecessary(t, modal.props.defaultTitle)}
      opened={opened}
      onClose={handleClose}
    >
      {modal.reference.content}
    </Modal>
  );
};

export const useIsModalOpen = () => {
  const context = useContext(ModalContext);
  if (!context) throw new Error("ModalContext is not provided");
  return context.isModalOpen;
};

interface OpenModalOptions {
  keepMounted?: boolean;
  onClose?: () => void;
  title?: stringOrTranslation;
}

export const useModalAction = <TModal extends ModalDefinition>(modal: TModal) => {
  const context = useContext(ModalContext);

  if (!context) throw new Error("ModalContext is not provided");

  return {
    openModal: (innerProps: inferInnerProps<TModal>, options: OpenModalOptions | void) => {
      // void actually is undefined
      context.openModalInner({ modal, innerProps, options: options ?? {} });
    },
  };
};

export const useLazyModalAction = <TModal extends ModalDefinition>(loadModal: () => Promise<TModal>) => {
  const context = useContext(ModalContext);

  if (!context) throw new Error("ModalContext is not provided");

  return {
    openModal: async (innerProps: inferInnerProps<TModal>, options: OpenModalOptions | void, signal: AbortSignal) => {
      const modal = await loadModal();
      if (signal.aborted) return false;
      context.openModalInner({ modal, innerProps, options: options ?? {} });
      return true;
    },
  };
};

export const useConfirmModal = () => {
  const { openModal } = useModalAction(ConfirmModal);

  return {
    openConfirmModal: (props: ConfirmModalProps, options?: Pick<OpenModalOptions, "onClose">) =>
      openModal(props, { title: props.title, onClose: options?.onClose }),
  };
};
