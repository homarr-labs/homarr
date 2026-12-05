"use client";

// PROTOTYPE (throwaway): in-memory Smart Stack state shared by every variant. No persistence.
import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@mantine/hooks";
import { useSearchParams } from "next/navigation";

import type { WidgetKind } from "@homarr/definitions";

export interface StackCatalogEntry {
  kind: WidgetKind;
  shape: "tall table" | "small" | "media" | "square";
  natural: { width: number; height: number };
  min: { width: number; height: number };
  usesMock: boolean;
}

export const stackCatalog: StackCatalogEntry[] = [
  {
    kind: "downloads",
    shape: "tall table",
    natural: { width: 520, height: 400 },
    min: { width: 300, height: 220 },
    usesMock: true,
  },
  {
    kind: "clock",
    shape: "small",
    natural: { width: 220, height: 160 },
    min: { width: 120, height: 90 },
    usesMock: false,
  },
  {
    kind: "mediaReleases",
    shape: "media",
    natural: { width: 440, height: 340 },
    min: { width: 260, height: 200 },
    usesMock: true,
  },
  {
    kind: "calendar",
    shape: "square",
    natural: { width: 360, height: 380 },
    min: { width: 300, height: 300 },
    usesMock: true,
  },
  {
    kind: "mediaServer",
    shape: "tall table",
    natural: { width: 520, height: 360 },
    min: { width: 320, height: 200 },
    usesMock: true,
  },
];

export interface StackEntry {
  id: string;
  kind: WidgetKind;
}

export interface StackOptions {
  rotate: boolean;
  intervalSeconds: number;
  indicator: "deck" | "dots" | "count" | "bar" | "none";
  pauseOnHover: boolean;
  resumeAfterSeconds: number;
  firstWidget: "first" | "last-viewed" | "random";
  transition: "roll" | "fade" | "none";
  showTitle: boolean;
  scaleUpSmall: boolean;
}

export const defaultStackOptions: StackOptions = {
  rotate: true,
  intervalSeconds: 8,
  indicator: "dots",
  pauseOnHover: true,
  resumeAfterSeconds: 20,
  firstWidget: "first",
  transition: "roll",
  showTitle: true,
  scaleUpSmall: true,
};

const variantDefaultIndicator: Partial<Record<string, StackOptions["indicator"]>> = { c: "deck" };

export const getCatalogEntry = (kind: WidgetKind) =>
  stackCatalog.find((entry) => entry.kind === kind) ?? (stackCatalog[0] as StackCatalogEntry);

export interface StackTransition {
  from: number;
  to: number;
  direction: 1 | -1;
}

let nextId = 0;
const createEntry = (kind: WidgetKind): StackEntry => ({ id: `${kind}-${nextId++}`, kind });

export const usePrototypeFlags = () => {
  const params = useSearchParams();
  const systemReduced = useReducedMotion();
  return {
    variant: params.get("variant") ?? "a",
    edit: params.get("edit") === "1",
    options: params.get("options") === "1",
    frozenMid: params.get("freeze") === "mid",
    paused: params.get("paused") === "1",
    start: Number(params.get("start") ?? 0),
    indicator: params.get("indicator") as StackOptions["indicator"] | null,
    reducedMotion: params.get("reduced") === "1" || systemReduced,
  };
};

export const useStack = () => {
  const flags = usePrototypeFlags();
  const [entries, setEntries] = useState<StackEntry[]>(() => [
    createEntry("downloads"),
    createEntry("clock"),
    createEntry("mediaReleases"),
  ]);
  const [options, setOptions] = useState<StackOptions>(() => ({
    ...defaultStackOptions,
    indicator: flags.indicator ?? variantDefaultIndicator[flags.variant] ?? defaultStackOptions.indicator,
    rotate: !flags.paused,
  }));
  const [index, setIndex] = useState(() => Math.min(flags.start, 2));
  const [transition, setTransition] = useState<StackTransition | null>(() => {
    if (!flags.frozenMid) return null;
    const from = Math.min(flags.start, 2);
    return { from, to: (from + 1) % 3, direction: 1 };
  });
  const [editing, setEditing] = useState(flags.edit);
  const [optionsOpen, setOptionsOpen] = useState(flags.options);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [interactionHold, setInteractionHold] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const count = entries.length;
  const visibleIndex = transition?.to ?? index;

  const goTo = useCallback(
    (target: number, direction: 1 | -1, source: "user" | "auto") => {
      if (count < 2 || flags.frozenMid) return;
      const to = ((target % count) + count) % count;
      if (to === index && !transition) return;
      if (source === "user") {
        setInteractionHold(true);
        clearTimeout(holdTimer.current);
        holdTimer.current = setTimeout(() => setInteractionHold(false), options.resumeAfterSeconds * 1000);
      }
      const instant = options.transition === "none";
      setTransition(instant ? null : { from: transition?.to ?? index, to, direction });
      setIndex(to);
    },
    [count, flags.frozenMid, index, options.resumeAfterSeconds, options.transition, transition],
  );

  const next = useCallback(
    (source: "user" | "auto" = "user") => goTo(visibleIndex + 1, 1, source),
    [goTo, visibleIndex],
  );
  const previous = useCallback(() => goTo(visibleIndex - 1, -1, "user"), [goTo, visibleIndex]);
  const finishTransition = useCallback(() => {
    if (!flags.frozenMid) setTransition(null);
  }, [flags.frozenMid]);

  const holdReason: string | null = (() => {
    if (!options.rotate) return "rotation off";
    if (count < 2) return "single widget";
    if (editing) return "editing";
    if (flags.frozenMid) return "frozen for capture";
    if (options.pauseOnHover && hovered) return "hover";
    if (options.pauseOnHover && focused) return "focus";
    if (interactionHold) return `manual change (resumes after ${options.resumeAfterSeconds}s)`;
    return null;
  })();

  useEffect(() => {
    if (holdReason) {
      setDeadline(null);
      return;
    }
    const interval = options.intervalSeconds * 1000;
    setDeadline(Date.now() + interval);
    const timer = setTimeout(() => next("auto"), interval);
    return () => clearTimeout(timer);
  }, [holdReason, options.intervalSeconds, index, next]);

  useEffect(() => () => clearTimeout(holdTimer.current), []);

  const add = (kind: WidgetKind) => setEntries((current) => [...current, createEntry(kind)]);
  const remove = (id: string) => {
    setEntries((current) => current.filter((entry) => entry.id !== id));
    setIndex(0);
    setTransition(null);
  };
  const move = (id: string, delta: -1 | 1) =>
    setEntries((current) => {
      const from = current.findIndex((entry) => entry.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= current.length) return current;
      const copy = [...current];
      const [item] = copy.splice(from, 1);
      if (item) copy.splice(to, 0, item);
      return copy;
    });
  const reorder = (from: number, to: number) =>
    setEntries((current) => {
      const copy = [...current];
      const [item] = copy.splice(from, 1);
      if (item) copy.splice(to, 0, item);
      return copy;
    });

  return {
    flags,
    entries,
    options,
    setOptions,
    index,
    visibleIndex,
    transition,
    finishTransition,
    goTo,
    next,
    previous,
    editing,
    setEditing,
    optionsOpen,
    setOptionsOpen,
    setHovered,
    setFocused,
    holdReason,
    deadline,
    add,
    remove,
    move,
    reorder,
    reducedMotion: flags.reducedMotion,
  };
};

export type StackApi = ReturnType<typeof useStack>;

export const stackKeyHandler = (stack: StackApi) => (event: React.KeyboardEvent) => {
  if (event.target !== event.currentTarget) return;
  if (event.key === "ArrowDown" || event.key === "PageDown") {
    event.preventDefault();
    event.stopPropagation();
    stack.next();
  }
  if (event.key === "ArrowUp" || event.key === "PageUp") {
    event.preventDefault();
    event.stopPropagation();
    stack.previous();
  }
  if (event.key === "Home") {
    event.preventDefault();
    stack.goTo(0, -1, "user");
  }
  if (event.key === "End") {
    event.preventDefault();
    stack.goTo(stack.entries.length - 1, 1, "user");
  }
  if (event.key === "Enter" && !stack.editing) {
    event.preventDefault();
    stack.setEditing(true);
  }
};

const canScroll = (element: HTMLElement | null, boundary: HTMLElement, deltaY: number) => {
  let node = element;
  while (node && node !== boundary) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
      if (deltaY > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) return true;
      if (deltaY < 0 && node.scrollTop > 0) return true;
    }
    node = node.parentElement;
  }
  return false;
};

export const useStackGestures = (stack: StackApi, options: { wheel: boolean; swipe: boolean }) => {
  const ref = useRef<HTMLDivElement>(null);
  const wheelAccumulator = useRef(0);
  const lockedUntil = useRef(0);
  const touchStart = useRef<{ x: number; y: number; scrollable: boolean } | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || stack.editing) return;
    const onWheel = (event: WheelEvent) => {
      if (!options.wheel) return;
      if (canScroll(event.target as HTMLElement, element, event.deltaY)) return;
      event.preventDefault();
      if (Date.now() < lockedUntil.current) return;
      wheelAccumulator.current += event.deltaY;
      if (Math.abs(wheelAccumulator.current) < 60) return;
      if (wheelAccumulator.current > 0) stack.next();
      else stack.previous();
      wheelAccumulator.current = 0;
      lockedUntil.current = Date.now() + 550;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!options.swipe || event.pointerType === "mouse") return;
      touchStart.current = {
        x: event.clientX,
        y: event.clientY,
        scrollable:
          canScroll(event.target as HTMLElement, element, 1) || canScroll(event.target as HTMLElement, element, -1),
      };
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = touchStart.current;
      touchStart.current = null;
      if (!start || start.scrollable) return;
      const dy = event.clientY - start.y;
      if (Math.abs(dy) < 36 || Math.abs(dy) < Math.abs(event.clientX - start.x)) return;
      if (dy < 0) stack.next();
      else stack.previous();
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("pointerdown", onPointerDown);
    element.addEventListener("pointerup", onPointerUp);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointerup", onPointerUp);
    };
  }, [stack, options.wheel, options.swipe]);

  return ref;
};

export const useNow = (active: boolean) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
};
