import { getImageMatchRank, normalizeImageName } from "@homarr/common";
import type { Database } from "@homarr/db";
import { and, like } from "@homarr/db";
import { icons } from "@homarr/db/schema";

import type { LocalIconAccess } from "./icon-catalog";
import { getVisibleIconsWhere } from "./icon-catalog";

export const getIconForName = (db: Database, name: string, access: LocalIconAccess) => {
  return db.query.icons.findFirst({
    where: and(getVisibleIconsWhere(db, access), like(icons.name, `%${name}%`)),
  });
};

// Only exact name matches (ranks 0 and 1 of the icon picker) are accepted, so a short hostname label
// like "app" can't pick an unrelated icon. Only the first hostname label is used, since the others
// are usually the owner's domain or a dns provider (myserver.duckdns.org). It's tried before the
// title, since self hosted apps are usually named by their subdomain while titles vary widely or
// come from a bot challenge.
export const getIconForWebsiteAsync = async (
  db: Database,
  href: string,
  title: string | null,
  access: LocalIconAccess,
) => {
  const { hostname } = new URL(href);
  const isAddress = /^[\d.]+$/.test(hostname) || hostname.startsWith("[");
  const firstLabel = isAddress ? "" : (hostname.replace(/^www\./, "").split(".")[0] ?? "");
  const searches = [firstLabel, title ?? ""].map(normalizeImageName).filter((search) => search.length > 0);
  if (searches.length === 0) return null;

  // Ranked in memory like the icon picker, so normalized matches (homeassistant, home-assistant.svg) aren't missed
  const allIcons = await db.query.icons.findMany({
    where: getVisibleIconsWhere(db, access),
    columns: { name: true, url: true },
    with: { repository: { columns: { slug: true } } },
  });

  for (const search of searches) {
    // Same order as the icon picker: local icons first, then repositories by slug, svg before other formats
    const bestMatch = allIcons
      .flatMap((icon) => {
        const rank = getImageMatchRank(search, icon.name);
        return rank !== null && rank <= 1 ? [{ icon, rank }] : [];
      })
      .toSorted(
        (a, b) =>
          a.rank - b.rank ||
          Number(a.icon.repository.slug !== "local") - Number(b.icon.repository.slug !== "local") ||
          a.icon.repository.slug.localeCompare(b.icon.repository.slug) ||
          Number(b.icon.name.toLowerCase().endsWith(".svg")) - Number(a.icon.name.toLowerCase().endsWith(".svg")),
      )[0];
    if (bestMatch) return bestMatch.icon.url;
  }

  return null;
};
