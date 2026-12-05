"use client";

import type { FocusEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@mantine/hooks";

import type { DeckOptions } from "@homarr/boards/deck";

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

const readStoredIndex = (storageKey: string) => {
  try {
    return Number(window.localStorage.getItem(storageKey));
  } catch {
    return Number.NaN;
  }
};

const writeStoredIndex = (storageKey: string, index: number) => {
  try {
    window.localStorage.setItem(storageKey, String(index));
  } catch {
    return;
  }
};

const readInitialIndex = ({ firstCard, storageKey }: DeckRotationOptions, count: number) => {
  if (count < 2) return 0;
  if (firstCard === "random") return Math.floor(Math.random() * count);
  if (firstCard !== "lastViewed") return 0;
  const stored = readStoredIndex(storageKey);
  if (!Number.isInteger(stored)) return 0;
  return wrap(stored, count);
};

export const useDeckRotation = (count: number, options: DeckRotationOptions) => {
  const reducedMotion = useReducedMotion();
  const [rawIndex, setIndex] = useState(0);
  const [transition, setTransition] = useState<DeckTransition | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [held, setHeld] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const index = wrap(rawIndex, Math.max(count, 1));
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
      setIndex(to);
      if (options.firstCard === "lastViewed") writeStoredIndex(options.storageKey, to);
    },
    [animates, count, effect, index, options.firstCard, options.resumeAfterSeconds, options.storageKey],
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
  const initialCount = useRef(count);
  useEffect(() => {
    setIndex(readInitialIndex(initialOptions.current, initialCount.current));
  }, []);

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
