"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ActionIcon, Box, Flex, Menu, Text, UnstyledButton } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { IconChevronDown, IconChevronUp, IconPlayerPause, IconPlayerPlay, IconSelector } from "@tabler/icons-react";

import type { ContainerDeck, DeckCard } from "@homarr/boards/deck";
import { useEditMode } from "@homarr/boards/edit-mode";
import { useI18n } from "@homarr/translation/client";
import { zoomCompensatedSize } from "@homarr/ui";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { DECK_FOOTER_HEIGHT } from "~/components/board/layout";
import { useBoardGridPortalHost } from "../grid/grid-portal-host";
import { DeckActivityObserver } from "./deck-activity-observer";
import { getDeckStorageKey, resolveDeckCardSelection, usePendingDeckCard } from "./deck-card-selection";
import { DeckIndicator } from "./deck-indicator";
import { useDeckCardTitle } from "./use-deck-card-title";
import type { DeckTransition } from "./use-deck-rotation";
import { useDeckRotation } from "./use-deck-rotation";
import { useDeckSwipe } from "./use-deck-swipe";
import classes from "./deck.module.css";

const DeckCardMenu = dynamic(() => import("./deck-card-menu").then((module) => module.DeckCardMenu), { ssr: false });

interface ContainerDeckViewProps {
  section: ContainerSectionItem;
  deck: ContainerDeck;
  label: string;
  collapsed: boolean;
  renderCard: (card: DeckCard) => ReactNode;
}

const layerClasses = {
  roll: {
    in: { [1]: classes.rollInNext, [-1]: classes.rollInPrevious },
    out: { [1]: classes.rollOutNext, [-1]: classes.rollOutPrevious },
  },
  fade: {
    in: { [1]: classes.fadeIn, [-1]: classes.fadeIn },
    out: { [1]: classes.fadeOut, [-1]: classes.fadeOut },
  },
};

const getLayerClass = (transition: DeckTransition, role: "in" | "out") =>
  layerClasses[transition.effect][role][transition.direction];

export const ContainerDeckView = ({ section, deck, label, collapsed, renderCard }: ContainerDeckViewProps) => {
  const [isEditMode] = useEditMode();
  const t = useI18n("section.container.deck");
  const getTitle = useDeckCardTitle();
  const count = deck.cards.length;
  const { announce } = useBoardGridPortalHost();
  const [pickerOpen, setPickerOpen] = useState(false);
  const onManualChange = useCallback(
    (card: DeckCard, index: number) => {
      const position = t("currentCard", {
        title: getTitle(card, index),
        index: String(index + 1),
        count: String(count),
      });
      announce(t("target", { container: label, card: position }));
    },
    [announce, count, getTitle, label, t],
  );
  const rotation = useDeckRotation(deck.cards, {
    ...deck.options,
    storageKey: getDeckStorageKey(deck.sectionId),
    paused: isEditMode || collapsed,
    suspended: pickerOpen,
    onManualChange,
  });
  const swipe = useDeckSwipe({ onNext: rotation.next, onPrevious: rotation.previous });
  const { ref: footerRef, width: footerWidth, height: footerHeight } = useElementSize();
  const width = footerHeight > 0 ? (footerWidth / footerHeight) * DECK_FOOTER_HEIGHT : Infinity;
  const rotating = !isEditMode && deck.options.rotate && count > 1;
  const showPause = rotating && width >= 156;
  const hasExtraControl = isEditMode || showPause;
  const combinedMenu = isEditMode && width < 64;
  const showArrows = count > 1 && width >= (hasExtraControl ? 130 : 98);
  const centerWidth = width - 8 - (showArrows ? 64 : 0) - (hasExtraControl ? 32 : 0);
  const showPosition = centerWidth >= (count > 9 ? 38 : 26);
  const showTitle = deck.options.showTitle && centerWidth >= 68;
  const showSelector =
    !showPosition ||
    centerWidth >= 92 ||
    (!showArrows && centerWidth >= 56) ||
    deck.options.indicator === "none" ||
    count === 1;
  const compact = centerWidth < 78;
  const pendingCardId = usePendingDeckCard(deck.sectionId);
  const { goTo, selectedCardId } = rotation;

  useEffect(() => {
    if (!pendingCardId) return;
    const index = deck.cards.findIndex(({ id }) => id === pendingCardId);
    if (index < 0) return;
    if (selectedCardId === pendingCardId) {
      resolveDeckCardSelection(deck.sectionId, pendingCardId);
      return;
    }
    goTo(index);
  }, [deck.cards, deck.sectionId, goTo, pendingCardId, selectedCardId]);

  const card = deck.cards[rotation.index];
  const transition = rotation.transition;
  const outgoing = transition ? deck.cards[transition.from] : undefined;
  if (!card) return null;
  const title = getTitle(card, rotation.index);
  const position = { index: String(rotation.index + 1), count: String(count) };
  const { userPaused, toggleRotation } = rotation;
  const rotationLabel = t(userPaused ? "resume" : "pause", { name: label });
  const RotationIcon = userPaused ? IconPlayerPlay : IconPlayerPause;
  const navigationItems = (
    <>
      {rotating && !showPause && (
        <>
          <Menu.Item leftSection={<RotationIcon size={16} />} onClick={toggleRotation}>
            {rotationLabel}
          </Menu.Item>
          <Menu.Divider />
        </>
      )}
      {deck.cards.map((entry, index) => (
        <Menu.RadioItem
          key={entry.id}
          value={entry.id}
          checked={entry.id === card.id}
          data-autofocus={entry.id === card.id || undefined}
          onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
          onChange={() => goTo(index)}
          closeMenuOnClick
          rightSection={
            <Text component="span" size="xs" aria-hidden>
              {index + 1}
            </Text>
          }
        >
          {getTitle(entry, index)}
        </Menu.RadioItem>
      ))}
    </>
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || target.closest("[role=menu]")) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const footerDeck = target.closest("[data-deck-footer]")?.closest("[data-board-container-deck]");
    if (target !== event.currentTarget && footerDeck !== event.currentTarget) return;
    event.preventDefault();
    if (target.closest("[aria-haspopup]")) return;
    if (event.key === "ArrowDown") {
      rotation.next();
    }
    if (event.key === "ArrowUp") {
      rotation.previous();
    }
  };

  return (
    <Flex
      className={classes.deck}
      direction="column"
      pos="relative"
      h="100%"
      tabIndex={0}
      role="group"
      aria-roledescription={t("roleDescription")}
      aria-label={t("region", { name: label, title, index: String(rotation.index + 1), count: String(count) })}
      onKeyDown={handleKeyDown}
      data-board-container-deck
      {...rotation.rootProps}
    >
      {section.options.autoExpand.enabled && count > 1 && (
        <DeckActivityObserver section={section} card={card} outgoing={outgoing} />
      )}
      <Box
        className={classes.cardArea}
        pos="relative"
        flex={1}
        mih={0}
        data-transitioning={transition ? true : undefined}
      >
        {transition && outgoing && (
          <Box key={`${outgoing.id}-out`} className={getLayerClass(transition, "out")} pos="absolute" inset={0} inert>
            {renderCard(outgoing)}
          </Box>
        )}
        <Box
          key={card.id}
          className={transition ? getLayerClass(transition, "in") : undefined}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) rotation.finishTransition();
          }}
          style={swipe.offset === null ? undefined : { transform: `translateY(${swipe.offset / 3}px)` }}
        >
          {renderCard(card)}
        </Box>
      </Box>
      <Box
        pos="relative"
        flex="none"
        h="var(--deck-peek-height)"
        display={section.height === 1 ? "none" : undefined}
        inert
        aria-hidden
      >
        {count > 1 && (
          <Box
            component="span"
            className={classes.peek}
            pos="absolute"
            top={0}
            left="3%"
            right="3%"
            h="60%"
            opacity={0.85}
          />
        )}
        {count > 2 && (
          <Box
            component="span"
            className={classes.peek}
            pos="absolute"
            top={0}
            left="6%"
            right="6%"
            h="100%"
            opacity={0.55}
          />
        )}
      </Box>
      <Box
        className={classes.footer}
        pos="relative"
        flex="none"
        h="var(--deck-footer-height)"
        mb="var(--deck-inset)"
        data-deck-footer
        data-editing={isEditMode || undefined}
        data-grid-no-drag
        data-dragging={swipe.offset === null ? undefined : true}
        data-compact={compact || undefined}
        data-narrow={width < 32 || undefined}
        ref={footerRef}
        {...swipe.handleProps}
      >
        {showArrows && (
          <ActionIcon
            className={classes.control}
            size="var(--deck-control-size)"
            variant="subtle"
            color="gray"
            aria-label={t("previous", { name: label })}
            onClick={rotation.previous}
          >
            <IconChevronUp style={zoomCompensatedSize(18)} />
          </ActionIcon>
        )}
        {showPause && (
          <ActionIcon
            className={classes.control}
            size="var(--deck-control-size)"
            variant="subtle"
            color="gray"
            aria-label={rotationLabel}
            title={rotationLabel}
            onClick={toggleRotation}
          >
            <RotationIcon style={zoomCompensatedSize(16)} />
          </ActionIcon>
        )}
        {!combinedMenu && (
          <Menu withinPortal position="top" onChange={setPickerOpen} withInitialFocusPlaceholder={false}>
            <Menu.Target>
              <UnstyledButton
                className={classes.picker}
                aria-label={t("choose", { name: label, title, ...position })}
                title={t("currentCard", { title, ...position })}
              >
                {showTitle && (
                  <Text component="span" size="sm" fw={600} truncate="end" miw={0}>
                    {title}
                  </Text>
                )}
                {showPosition && (
                  <DeckIndicator
                    kind={deck.options.indicator}
                    count={count}
                    index={rotation.index}
                    deadline={rotation.deadline}
                    intervalSeconds={deck.options.intervalSeconds}
                    maxWidth={centerWidth - (showTitle ? 72 : 24)}
                  />
                )}
                {showSelector && <IconSelector style={zoomCompensatedSize(15)} />}
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown className={classes.dropdown}>
              <Menu.Label c="var(--mantine-color-text)">{label}</Menu.Label>
              {navigationItems}
            </Menu.Dropdown>
          </Menu>
        )}
        {showArrows && (
          <ActionIcon
            className={classes.control}
            size="var(--deck-control-size)"
            variant="subtle"
            color="gray"
            aria-label={t("next", { name: label })}
            onClick={rotation.next}
          >
            <IconChevronDown style={zoomCompensatedSize(18)} />
          </ActionIcon>
        )}
        {isEditMode && (
          <DeckCardMenu section={section} deck={deck} cardIndex={rotation.index} label={label}>
            {combinedMenu && navigationItems}
          </DeckCardMenu>
        )}
      </Box>
    </Flex>
  );
};
