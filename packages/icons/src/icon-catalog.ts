import { getImageMatchRank, normalizeImageName } from "@homarr/common";
import type { Database, SQL } from "@homarr/db";
import { eq, inArray, ne, or, sql } from "@homarr/db";
import { iconRepositories, icons, medias } from "@homarr/db/schema";

import { createLocalImageUrl, LOCAL_ICON_REPOSITORY_SLUG } from "./local";

export const iconCatalogSettingKey = "iconCatalogCache";

export interface IconCatalogValidator {
  etag: string;
  repositoryId: string;
  iconCount: number;
}

interface IconCatalogState {
  revision: string;
  etags: Record<string, IconCatalogValidator | string>;
}

export async function getIconCatalogStateAsync(database: Database) {
  const row = await database.query.serverSettings.findFirst({
    columns: { value: true },
    where: (table) => eq(table.settingKey, iconCatalogSettingKey),
  });
  return row && { value: row.value, state: JSON.parse(row.value) as IconCatalogState };
}

export type LocalIconAccess = "all" | { creatorId: string } | null;

export function getVisibleIconsWhere(database: Database, access: LocalIconAccess) {
  if (access === "all") return undefined;
  const external = inArray(
    icons.iconRepositoryId,
    database
      .select({ id: iconRepositories.id })
      .from(iconRepositories)
      .where(ne(iconRepositories.slug, LOCAL_ICON_REPOSITORY_SLUG)),
  );
  if (!access) return external;
  const owned = database
    .select({ url: sql<string>`${createLocalImageUrl("")} || ${medias.id}` })
    .from(medias)
    .where(eq(medias.creatorId, access.creatorId));
  return or(external, inArray(icons.url, owned));
}

const readIconGroupsAsync = (
  database: Database,
  scope: "all" | "local" | "external",
  limit?: number,
  visibleIcons?: SQL,
) =>
  database.query.iconRepositories.findMany({
    where: (table) => {
      if (scope === "local") return eq(table.slug, LOCAL_ICON_REPOSITORY_SLUG);
      if (scope === "external") return ne(table.slug, LOCAL_ICON_REPOSITORY_SLUG);
    },
    orderBy: (table, { asc }) => [
      sql`CASE WHEN ${table.slug} = ${LOCAL_ICON_REPOSITORY_SLUG} THEN 0 ELSE 1 END`,
      asc(table.slug),
    ],
    with: {
      icons: {
        columns: { id: true, name: true, url: true },
        where: visibleIcons,
        orderBy: (table, { asc }) => [sql`CASE WHEN ${table.name} LIKE '%.svg' THEN 0 ELSE 1 END`, asc(table.name)],
        limit,
      },
    },
  });

type IconGroup = Awaited<ReturnType<typeof readIconGroupsAsync>>[number];
type Icon = IconGroup["icons"][number];

const externalCatalogs = new WeakMap<
  Database,
  { revision: string; groups: ReturnType<typeof loadExternalCatalogAsync> }
>();

async function loadExternalCatalogAsync(database: Database) {
  const groups = await readIconGroupsAsync(database, "external");
  return groups.map((group) => ({
    ...group,
    icons: group.icons.map((icon) => ({
      icon,
      compactName: normalizeImageName(icon.name || icon.url).replaceAll(" ", ""),
    })),
  }));
}

function getExternalCatalogAsync(database: Database, revision: string | undefined) {
  if (revision === undefined) return loadExternalCatalogAsync(database);
  const cached = externalCatalogs.get(database);
  if (cached?.revision === revision) return cached.groups;

  const groups = loadExternalCatalogAsync(database).catch((error: unknown) => {
    if (externalCatalogs.get(database)?.groups === groups) externalCatalogs.delete(database);
    throw error;
  });
  externalCatalogs.set(database, { revision, groups });
  return groups;
}

function rankIcons(term: string, candidates: Icon[], limit: number) {
  return candidates
    .flatMap((icon) => {
      const rank = getImageMatchRank(term, icon.name || icon.url);
      if (rank === null) return [];
      return [{ icon, rank }];
    })
    .toSorted(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.icon.name.toLowerCase().endsWith(".svg")) - Number(a.icon.name.toLowerCase().endsWith(".svg")) ||
        a.icon.name.localeCompare(b.icon.name),
    )
    .slice(0, limit)
    .map(({ icon }) => icon);
}

export async function findIconsAsync(
  database: Database,
  searchText: string,
  limitPerGroup: number,
  access: LocalIconAccess,
) {
  const term = normalizeImageName(searchText);
  const visibleIcons = getVisibleIconsWhere(database, access);
  if (term.length === 0) {
    const [groups, countIcons] = await Promise.all([
      readIconGroupsAsync(database, access ? "all" : "external", limitPerGroup, visibleIcons),
      database.$count(icons, visibleIcons),
    ]);
    return { icons: groups, countIcons };
  }

  const [catalog, local] = await Promise.all([
    getIconCatalogStateAsync(database),
    access ? readIconGroupsAsync(database, "local", undefined, visibleIcons) : [],
  ]);
  const external = await getExternalCatalogAsync(database, catalog?.state.revision);
  const countIcons = [...local, ...external].reduce((count, group) => count + group.icons.length, 0);

  // Every accepted rank requires each search token to occur in the compact name.
  // A single token narrows candidates without changing the ranker's matches.
  const token = term.split(" ").reduce((longest, word) => {
    if (word.length > longest.length) return word;
    return longest;
  });
  const matches = [
    ...local.map((group) => ({ ...group, icons: rankIcons(term, group.icons, limitPerGroup) })),
    ...external.map((group) => {
      const candidates = group.icons.filter(({ compactName }) => compactName.includes(token)).map(({ icon }) => icon);
      return { ...group, icons: rankIcons(term, candidates, limitPerGroup) };
    }),
  ];
  return { icons: matches.filter((group) => group.icons.length > 0), countIcons };
}
