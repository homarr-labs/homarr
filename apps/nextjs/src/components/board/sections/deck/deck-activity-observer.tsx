"use client";

import type { DeckCard } from "@homarr/boards/deck";
import { MediaServerActivityObserver } from "@homarr/widgets/media-server/use-current-streams";

import type { ContainerSectionItem } from "~/app/[locale]/boards/_types";
import { useSectionItems } from "../use-section-items";

interface Props {
  section: ContainerSectionItem;
  card: DeckCard;
  outgoing?: DeckCard;
}

export const DeckActivityObserver = ({ section, card, outgoing }: Props) => {
  const { items } = useSectionItems(section.id);
  const item = items.find(({ id }) => id === section.options.autoExpand.itemId);
  if (item?.kind !== "mediaServer" || item.integrationIds.length === 0) return null;

  return (
    <MediaServerActivityObserver
      integrationIds={item.integrationIds}
      options={item.options}
      poll={!card.itemIds.includes(item.id) && !outgoing?.itemIds.includes(item.id)}
    />
  );
};
