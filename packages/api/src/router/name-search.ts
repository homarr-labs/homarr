import type { Column } from "@homarr/db";
import { ilike, like, sql } from "@homarr/db";
import { isPostgresql } from "@homarr/db/collection";

const toGlobCharacter = (character: string) => {
  // Keep the existing LIKE wildcards and quote characters special only to GLOB.
  if (character === "%") return "*";
  if (character === "_") return "?";
  if ("*?[".includes(character)) return `[${character}]`;

  // A character class matches one code point. Expansions such as ß → SS would match a single S.
  const variants = new Set([character]);
  for (const variant of [character.toLowerCase(), character.toUpperCase()]) {
    if ([...variant].length === 1) variants.add(variant);
  }
  return variants.size === 1 ? character : `[${[...variants].join("")}]`;
};

export const nameContains = (column: Column, query: string) => {
  const pattern = `%${query}%`;
  if (isPostgresql()) return ilike(column, pattern);

  // SQLite LIKE ignores ASCII case only. GLOB lets us include both cases without filtering after pagination.
  if (!/\P{ASCII}/u.test(query)) return like(column, pattern);
  return sql`${column} GLOB ${Array.from(pattern, toGlobCharacter).join("")}`;
};
