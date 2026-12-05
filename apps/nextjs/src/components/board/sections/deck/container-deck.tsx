"use client";

import type { KeyboardEvent, ReactNode } from "react";
import dynamic from "next/dynamic";
import { ActionIcon, Box } from "@mantine/core";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";

import type { ContainerDeck, DeckCard } from "@homarr/boards/deck";
import { useEditMode } from "@homarr/boards/edit-mode";
import { useI18n } from "@homarr/translation/client";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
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
  renderCard: (card: DeckCard) => ReactNode;
}

const layerClass = (transition: DeckTransition, role: "in" | "out", reducedMotion: boolean, fade: boolean) => {
  if (reducedMotion || fade) return role === "in" ? classes.fadeIn : classes.fadeOut;
  if (transition.direction === 1) return role === "in" ? classes.rollInNext : classes.rollOutNext;
  return role === "in" ? classes.rollInPrevious : classes.rollOutPrevious;
};

export const ContainerDeckView = ({ section, deck, label, renderCard }: ContainerDeckViewProps) => {
  const [isEditMode] = useEditMode();
  const t = useI18n("section.container.deck");
  const getTitle = useDeckCardTitle();
  const count = deck.cards.length;
  const rotation = useDeckRotation(count, {
    ...deck.options,
    storageKey: `homarr-container-deck:${deck.sectionId}`,
    paused: isEditMode,
  });
  const swipe = useDeckSwipe({ onNext: rotation.next, onPrevious: rotation.previous });
  const card = deck.cards[rotation.index];
  const transition = rotation.transition;
  const outgoing = transition ? deck.cards[transition.from] : undefined;
  const fade = deck.options.transition === "fade";
  if (!card) return null;
  const title = getTitle(card, rotation.index);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target !== event.currentTarget && !target.closest("[data-deck-footer]")) return;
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
    <Box
      className={classes.deck}
      tabIndex={0}
      role="group"
      aria-roledescription={t("roleDescription")}
      aria-label={t("region", { name: label, title, index: String(rotation.index + 1), count: String(count) })}
      onKeyDown={handleKeyDown}
      data-board-container-deck
      {...rotation.rootProps}
    >
      <Box className={classes.cardArea} data-transitioning={transition ? true : undefined}>
        {transition && outgoing && (
          <Box
            key={`${outgoing.id}-out`}
            className={`${classes.outgoing} ${layerClass(transition, "out", rotation.reducedMotion, fade)}`}
            inert
            aria-hidden
          >
            {renderCard(outgoing)}
          </Box>
        )}
        <Box
          key={card.id}
          className={transition ? layerClass(transition, "in", rotation.reducedMotion, fade) : undefined}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) rotation.finishTransition();
          }}
          style={swipe.offset === null ? undefined : { transform: `translateY(${swipe.offset / 3}px)` }}
        >
          {renderCard(card)}
        </Box>
      </Box>
      <Box className={classes.peeks} inert aria-hidden>
        {count > 1 && <span className={classes.peek} data-depth="1" />}
        {count > 2 && <span className={classes.peek} data-depth="2" />}
      </Box>
      <Box
        className={classes.footer}
        data-deck-footer
        data-grid-no-drag
        data-dragging={swipe.offset === null ? undefined : true}
        {...swipe.handleProps}
      >
        <span className={classes.handle} aria-hidden />
        <Box className={classes.footerStart}>
          <ActionIcon
            size="var(--deck-control-size)"
            variant="subtle"
            color="gray"
            disabled={count < 2}
            aria-label={t("previous", { name: label })}
            onClick={rotation.previous}
          >
            <IconChevronUp size={16} />
          </ActionIcon>
        </Box>
        <DeckIndicator
          kind={deck.options.indicator}
          count={count}
          index={rotation.index}
          deadline={rotation.deadline}
          intervalSeconds={deck.options.intervalSeconds}
          title={deck.options.showTitle ? title : undefined}
        />
        <Box className={classes.footerEnd}>
          <ActionIcon
            size="var(--deck-control-size)"
            variant="subtle"
            color="gray"
            disabled={count < 2}
            aria-label={t("next", { name: label })}
            onClick={rotation.next}
          >
            <IconChevronDown size={16} />
          </ActionIcon>
          {isEditMode && (
            <DeckCardMenu
              section={section}
              deck={deck}
              cardIndex={rotation.index}
              label={label}
              onSelect={(index) => rotation.goTo(index, index > rotation.index ? 1 : -1)}
            />
          )}
        </Box>
      </Box>
    </Box>
  );
};
