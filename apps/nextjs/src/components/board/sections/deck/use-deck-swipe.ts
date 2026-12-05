"use client";

import type { PointerEvent } from "react";
import { useRef, useState } from "react";

const SWIPE_THRESHOLD = 28;
const AXIS_LOCK_DISTANCE = 6;

interface DeckSwipeOptions {
  onNext: () => void;
  onPrevious: () => void;
}

export const useDeckSwipe = ({ onNext, onPrevious }: DeckSwipeOptions) => {
  const [offset, setOffset] = useState<number | null>(null);
  const start = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const end = (event: PointerEvent<HTMLElement>) => {
    const origin = start.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    start.current = null;
    setOffset(null);
    if (event.type !== "pointerup") return;
    const dy = event.clientY - origin.y;
    if (Math.abs(dy) < Math.abs(event.clientX - origin.x)) return;
    if (dy < -SWIPE_THRESHOLD) onNext();
    if (dy > SWIPE_THRESHOLD) onPrevious();
  };

  const handleProps = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
      start.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const origin = start.current;
      if (!origin || origin.pointerId !== event.pointerId) return;
      const dy = event.clientY - origin.y;
      const dx = event.clientX - origin.x;
      if (offset === null && (Math.abs(dy) < AXIS_LOCK_DISTANCE || Math.abs(dy) < Math.abs(dx))) return;
      setOffset(dy);
    },
    onPointerUp: end,
    onPointerCancel: end,
  };

  return { offset, handleProps };
};
