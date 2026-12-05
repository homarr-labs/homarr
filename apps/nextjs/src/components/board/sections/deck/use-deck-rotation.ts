"use client";

import type { FocusEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@mantine/hooks";

import type { DeckOptions } from "@homarr/boards/deck";

export interface DeckTransition {
  from: number;
  to: number;
  direction: 1 | -1;
}

interface DeckRotationOptions extends DeckOptions {
  storageKey: string;
  paused: boolean;
}

const wrap = (index: number, count: number) => ((index % count) + count) % count;

const readInitialIndex = ({ firstCard, storageKey }: DeckRotationOptions, count: number) => {
  if (count < 2) return 0;
  if (firstCard === "random") return Math.floor(Math.random() * count);
  if (firstCard !== "lastViewed") return 0;
  const stored = Number(window.localStorage.getItem(storageKey));
  if (!Number.isInteger(stored)) return 0;
  return wrap(stored, count);
};

export const useDeckRotation = (count: number, options: DeckRotationOptions) => {
  const reducedMotion = useReducedMotion();
  const [rawIndex, setIndex] = useState(0);
  const [transition, setTransition] = useState<DeckTransition | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [heldUntil, setHeldUntil] = useState(0);
  const [deadline, setDeadline] = useState<number | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const index = wrap(rawIndex, Math.max(count, 1));
  const animate = options.transition !== "none" && !options.paused;

  const goTo = useCallback(
    (target: number, direction: 1 | -1, source: "user" | "auto" = "user") => {
      if (count < 2) return;
      const to = wrap(target, count);
      if (to === index) return;
      if (source === "user" && options.resumeAfterSeconds > 0) {
        const resumeAt = Date.now() + options.resumeAfterSeconds * 1000;
        setHeldUntil(resumeAt);
        clearTimeout(holdTimer.current);
        holdTimer.current = setTimeout(() => setHeldUntil(0), options.resumeAfterSeconds * 1000);
      }
      setTransition(animate ? { from: index, to, direction } : null);
      setIndex(to);
      if (options.firstCard === "lastViewed") window.localStorage.setItem(options.storageKey, String(to));
    },
    [animate, count, index, options.firstCard, options.resumeAfterSeconds, options.storageKey],
  );

  const next = useCallback(() => goTo(index + 1, 1), [goTo, index]);
  const previous = useCallback(() => goTo(index - 1, -1), [goTo, index]);
  const finishTransition = useCallback(() => setTransition(null), []);

  const held =
    options.paused || !options.rotate || count < 2 || heldUntil > 0 || (options.pauseOnHover && (hovered || focused));

  useEffect(() => {
    if (held) {
      setDeadline(null);
      return;
    }
    const interval = options.intervalSeconds * 1000;
    setDeadline(Date.now() + interval);
    const timer = setTimeout(() => goTo(index + 1, 1, "auto"), interval);
    return () => clearTimeout(timer);
  }, [goTo, held, index, options.intervalSeconds]);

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
    transition: animate ? transition : null,
    deadline,
    reducedMotion,
    next,
    previous,
    goTo,
    finishTransition,
    rootProps,
  };
};
