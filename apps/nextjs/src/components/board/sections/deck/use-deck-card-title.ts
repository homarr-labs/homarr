import type { DeckCard } from "@homarr/boards/deck";
import { useI18n } from "@homarr/translation/client";

export const useDeckCardTitle = () => {
  const t = useI18n("section.container.deck");
  return (card: DeckCard, index: number) => card.title || t("cardTitle", { index: String(index + 1) });
};
