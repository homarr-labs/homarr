"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { useEffect } from "react";
import dynamic from "next/dynamic";
import { ActionIcon, Box, Flex, Group, Menu, Text } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { IconChevronDown, IconChevronUp, IconSelector } from "@tabler/icons-react";

import type { ContainerDeck, DeckCard } from "@homarr/boards/deck";
import { useEditMode } from "@homarr/boards/edit-mode";
import { useI18n } from "@homarr/translation/client";
import { zoomCompensatedSize } from "@homarr/ui";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { resolveDeckCardSelection, usePendingDeckCard } from "./deck-card-selection";
import { DeckIndicator } from "./deck-indicator";
import { useDeckCardTitle } from "./use-deck-card-title";
import type { DeckTransition } from "./use-deck-rotation";
import { useDeckRotation } from "./use-deck-rotation";
import { useDeckSwipe } from "./use-deck-swipe";
import classes from "./deck.module.css";

const controlToFooterRatio = 28 / 34;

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
  const rotation = useDeckRotation(deck.cards, {
    ...deck.options,
    storageKey: `homarr-container-deck:${deck.sectionId}`,
    paused: isEditMode || collapsed,
  });
  const swipe = useDeckSwipe({ onNext: rotation.next, onPrevious: rotation.previous });
  const { ref: footerRef, width: footerWidth, height: footerHeight } = useElementSize();
  const { ref: centerRef, width: centerWidth } = useElementSize();
  const controlWidth = footerHeight * controlToFooterRatio;
  const isMeasured = footerWidth > 0 && controlWidth > 0;
  const isNarrow = isMeasured && footerWidth < controlWidth + 8;
  const showsCenter = !isMeasured || footerWidth >= controlWidth * 5 + 16;
  const showsPrevious = !isMeasured || footerWidth >= controlWidth * (isEditMode ? 3 : 2) + 12;
  const showsNext = !isMeasured || !isEditMode || footerWidth >= controlWidth * 2 + 8;
  const pendingCardId = usePendingDeckCard(deck.sectionId);
  const { goTo } = rotation;

  useEffect(() => {
    if (!pendingCardId) return;
    const index = deck.cards.findIndex(({ id }) => id === pendingCardId);
    if (index < 0) return;
    resolveDeckCardSelection(deck.sectionId, pendingCardId);
    goTo(index);
  }, [deck.cards, deck.sectionId, goTo, pendingCardId]);

  const card = deck.cards[rotation.index];
  const transition = rotation.transition;
  const outgoing = transition ? deck.cards[transition.from] : undefined;
  if (!card) return null;
  const title = getTitle(card, rotation.index);
  const position = { index: String(rotation.index + 1), count: String(count) };
  const navigationItems = (
    <>
      <Menu.Label>{t("currentCard", { title, ...position })}</Menu.Label>
      <Menu.Item leftSection={<IconChevronUp size={16} />} disabled={count < 2} onClick={rotation.previous}>
        {t("previous", { name: label })}
      </Menu.Item>
      <Menu.Item leftSection={<IconChevronDown size={16} />} disabled={count < 2} onClick={rotation.next}>
        {t("next", { name: label })}
      </Menu.Item>
    </>
  );
  const narrowTrigger = (
    <ActionIcon
      className={classes.narrowTrigger}
      size="var(--deck-control-size)"
      variant="default"
      data-deck-swipe
      aria-label={t("menu", { name: label, title })}
    >
      <IconSelector style={zoomCompensatedSize(16)} />
    </ActionIcon>
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const footerDeck = target.closest("[data-deck-footer]")?.closest("[data-board-container-deck]");
    if (target !== event.currentTarget && footerDeck !== event.currentTarget) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      rotation.next();
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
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
      <Box pos="relative" flex="none" h="var(--deck-peek-height)" inert aria-hidden>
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
        mx="var(--deck-inset)"
        mb="var(--deck-inset)"
        data-deck-footer
        data-grid-no-drag
        data-dragging={swipe.offset === null ? undefined : true}
        data-compact={showsCenter ? undefined : true}
        data-narrow={isNarrow || undefined}
        ref={footerRef}
        {...swipe.handleProps}
      >
        {isNarrow && isEditMode && (
          <DeckCardMenu section={section} deck={deck} cardIndex={rotation.index} label={label} target={narrowTrigger}>
            {navigationItems}
          </DeckCardMenu>
        )}
        {isNarrow && !isEditMode && (
          <Menu withinPortal position="top">
            <Menu.Target>{narrowTrigger}</Menu.Target>
            <Menu.Dropdown>{navigationItems}</Menu.Dropdown>
          </Menu>
        )}
        {!isNarrow && (
          <>
            <Box
              component="span"
              className={classes.handle}
              pos="absolute"
              top={3}
              left="50%"
              w={28}
              h={3}
              bg="var(--mantine-color-dimmed)"
              opacity={0.5}
              aria-hidden
            />
            <Group className={classes.footerStart} pos="relative" gap={2} wrap="nowrap">
              {showsPrevious && (
                <ActionIcon
                  size="var(--deck-control-size)"
                  variant="subtle"
                  color="gray"
                  disabled={count < 2}
                  aria-label={t("previous", { name: label })}
                  onClick={rotation.previous}
                >
                  <IconChevronUp style={zoomCompensatedSize(16)} />
                </ActionIcon>
              )}
            </Group>
            <Group
              ref={centerRef}
              className={classes.center}
              miw={0}
              gap={6}
              wrap="nowrap"
              justify="center"
              data-dots-centred={
                (deck.options.indicator === "dots" && deck.options.showTitle && count > 1) || undefined
              }
              aria-hidden
            >
              {showsCenter && deck.options.showTitle && (
                <Text className={classes.centreTitle} pos="relative" size="xs" fw={600} truncate="end" miw={0}>
                  {title}
                </Text>
              )}
              {showsCenter && (
                <DeckIndicator
                  kind={deck.options.indicator}
                  count={count}
                  index={rotation.index}
                  deadline={rotation.deadline}
                  intervalSeconds={deck.options.intervalSeconds}
                  maxWidth={centerWidth}
                />
              )}
            </Group>
            <Group className={classes.footerEnd} pos="relative" gap={2} wrap="nowrap" justify="flex-end">
              {showsNext && (
                <ActionIcon
                  size="var(--deck-control-size)"
                  variant="subtle"
                  color="gray"
                  disabled={count < 2}
                  aria-label={t("next", { name: label })}
                  onClick={rotation.next}
                >
                  <IconChevronDown style={zoomCompensatedSize(16)} />
                </ActionIcon>
              )}
              {isEditMode && (
                <DeckCardMenu section={section} deck={deck} cardIndex={rotation.index} label={label}>
                  {!showsNext && navigationItems}
                </DeckCardMenu>
              )}
            </Group>
          </>
        )}
      </Box>
    </Flex>
  );
};
