"use client";

import type { PointerEvent } from "react";
import { useRef, useState } from "react";

const SWIPE_THRESHOLD = 28;
const AXIS_LOCK_DISTANCE = 6;

interface DeckSwipeOptions {
  onNext: () => void;
  onPrevious: () => void;
}

interface SwipeStart {
  x: number;
  y: number;
  pointerId: number;
  axis: "x" | "y" | null;
}

export const useDeckSwipe = ({ onNext, onPrevious }: DeckSwipeOptions) => {
  const [offset, setOffset] = useState<number | null>(null);
  const start = useRef<SwipeStart | null>(null);

  const reset = () => {
    start.current = null;
    setOffset(null);
  };

  const handleProps = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const button = (event.target as Element).closest("button");
      if (button && !button.hasAttribute("data-deck-swipe")) return;
      start.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, axis: null };
      if (!button) event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const origin = start.current;
      if (!origin || origin.pointerId !== event.pointerId) return;
      const dy = event.clientY - origin.y;
      const dx = event.clientX - origin.x;
      if (!origin.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK_DISTANCE) return;
        origin.axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
        if (origin.axis === "y") event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (origin.axis === "y") setOffset(dy);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const origin = start.current;
      if (!origin || origin.pointerId !== event.pointerId) return;
      reset();
      if (origin.axis !== "y") return;
      const dy = event.clientY - origin.y;
      if (dy < -SWIPE_THRESHOLD) onNext();
      if (dy > SWIPE_THRESHOLD) onPrevious();
    },
    onPointerCancel: reset,
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      if (event.target === event.currentTarget) reset();
    },
  };

  return { offset, handleProps };
};
