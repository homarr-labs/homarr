"use client";

import type { FocusEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@mantine/hooks";

import type { DeckCard, DeckOptions } from "@homarr/boards/deck";

export interface DeckTransition {
  from: number;
  to: number;
  direction: 1 | -1;
  effect: "roll" | "fade";
}

interface DeckRotationOptions extends DeckOptions {
  storageKey: string;
  paused: boolean;
}

const wrap = (index: number, count: number) => ((index % count) + count) % count;

const readInitialCardId = ({ firstCard, storageKey }: DeckRotationOptions, cards: readonly DeckCard[]) => {
  const fallback = cards[0]?.id;
  if (cards.length < 2) return fallback;
  if (firstCard === "random") return cards[Math.floor(Math.random() * cards.length)]?.id;
  if (firstCard !== "lastViewed") return fallback;
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored?.startsWith("id:")) return cards.find(({ id }) => id === stored.slice(3))?.id ?? fallback;
    // Older selections stored a zero-based position.
    const index = Number(stored);
    return Number.isInteger(index) ? cards[wrap(index, cards.length)]?.id : fallback;
  } catch {
    return fallback;
  }
};

const writeStoredCardId = (storageKey: string, cardId: string) => {
  try {
    window.localStorage.setItem(storageKey, `id:${cardId}`);
  } catch {
    return;
  }
};

export const useDeckRotation = (cards: readonly DeckCard[], options: DeckRotationOptions) => {
  const count = cards.length;
  const reducedMotion = useReducedMotion();
  const [selectedCardId, setSelectedCardId] = useState<string>();
  const [transition, setTransition] = useState<DeckTransition | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [held, setHeld] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const index = Math.max(
    0,
    cards.findIndex(({ id }) => id === selectedCardId),
  );
  const animates = options.transition !== "none" && !options.paused;
  const effect = reducedMotion || options.transition === "fade" ? "fade" : "roll";

  const show = useCallback(
    (target: number, direction: 1 | -1, manual: boolean) => {
      if (count < 2) return;
      const to = wrap(target, count);
      if (to === index) return;
      if (manual && options.resumeAfterSeconds > 0) {
        setHeld(true);
        clearTimeout(holdTimer.current);
        holdTimer.current = setTimeout(() => setHeld(false), options.resumeAfterSeconds * 1000);
      }
      setTransition(animates ? { from: index, to, direction, effect } : null);
      setSelectedCardId(cards[to]?.id);
    },
    [animates, cards, count, effect, index, options.resumeAfterSeconds],
  );

  const next = useCallback(() => show(index + 1, 1, true), [index, show]);
  const previous = useCallback(() => show(index - 1, -1, true), [index, show]);
  const goTo = useCallback((target: number) => show(target, target > index ? 1 : -1, true), [index, show]);
  const finishTransition = useCallback(() => setTransition(null), []);

  useEffect(() => {
    if (options.paused) setTransition(null);
  }, [options.paused]);

  const paused =
    options.paused || !options.rotate || count < 2 || held || (options.pauseOnHover && (hovered || focused));

  useEffect(() => {
    if (paused) {
      setDeadline(null);
      return;
    }
    const interval = options.intervalSeconds * 1000;
    setDeadline(Date.now() + interval);
    const timer = setTimeout(() => show(index + 1, 1, false), interval);
    return () => clearTimeout(timer);
  }, [index, options.intervalSeconds, paused, show]);

  const initialOptions = useRef(options);
  const initialCards = useRef(cards);
  useEffect(() => {
    setSelectedCardId(readInitialCardId(initialOptions.current, initialCards.current));
  }, []);

  useEffect(() => {
    if (options.firstCard === "lastViewed" && selectedCardId) writeStoredCardId(options.storageKey, selectedCardId);
  }, [options.firstCard, options.storageKey, selectedCardId]);

  useEffect(() => () => clearTimeout(holdTimer.current), []);

  const rootProps = {
    onPointerEnter: () => setHovered(true),
    onPointerLeave: () => setHovered(false),
    onFocus: () => setFocused(true),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    },
  };

  return {
    index,
    transition: animates ? transition : null,
    deadline: reducedMotion ? null : deadline,
    next,
    previous,
    goTo,
    finishTransition,
    rootProps,
  };
};
