import { startTransition, useCallback, useState } from "react";

type ResizeListener = (size: DOMRectReadOnly) => void;

const resizeListeners = new WeakMap<Element, Set<ResizeListener>>();
let resizeObserver: ResizeObserver | undefined;

const getResizeObserver = () => {
  resizeObserver ??= new ResizeObserver((entries) => {
    startTransition(() => {
      for (const { target, contentRect } of entries) {
        resizeListeners.get(target)?.forEach((listener) => listener(contentRect));
      }
    });
  });
  return resizeObserver;
};

// Measuring a mounted board should not interrupt hydration of its widgets.
export const useDeferredElementSize = <TElement extends HTMLElement>() => {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((element: TElement | null) => {
    if (!element) return;
    const observer = getResizeObserver();
    const listener: ResizeListener = ({ width, height }) => {
      setSize((current) => {
        if (current.width === width && current.height === height) return current;
        return { width, height };
      });
    };

    let listeners = resizeListeners.get(element);
    if (!listeners) {
      listeners = new Set();
      resizeListeners.set(element, listeners);
      observer.observe(element);
    }
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      resizeListeners.delete(element);
      observer.unobserve(element);
    };
  }, []);
  return { ref, ...size };
};
