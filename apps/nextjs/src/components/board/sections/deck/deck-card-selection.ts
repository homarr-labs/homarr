import { useSyncExternalStore } from "react";

export const getDeckStorageKey = (sectionId: string) => `homarr-container-deck:${sectionId}`;

const pendingCardBySection = new Map<string, string>();
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const selectDeckCard = (sectionId: string, cardId: string) => {
  pendingCardBySection.set(sectionId, cardId);
  emit();
};

export const resolveDeckCardSelection = (sectionId: string, cardId: string) => {
  if (pendingCardBySection.get(sectionId) !== cardId) return;
  pendingCardBySection.delete(sectionId);
  emit();
};

export const usePendingDeckCard = (sectionId: string) =>
  useSyncExternalStore(
    subscribe,
    () => pendingCardBySection.get(sectionId) ?? null,
    () => null,
  );
