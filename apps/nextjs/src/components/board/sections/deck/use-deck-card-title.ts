import { useCallback } from "react";

import type { DeckCard } from "@homarr/boards/deck";
import { getDeckCardTitle } from "@homarr/boards/deck";
import { useI18n } from "@homarr/translation/client";

export const useDeckCardTitle = () => {
  const t = useI18n("section.container.deck");
  return useCallback(
    (card: Pick<DeckCard, "title">, index: number) =>
      getDeckCardTitle(card, index, (cardIndex) => t("cardTitle", { index: String(cardIndex + 1) })),
    [t],
  );
};
