import type { Column } from "@homarr/db";
import { like, sql } from "@homarr/db";
import { isPostgresql } from "@homarr/db/collection";

// Unicode 17 simple case folding: group C/S mappings by target, with the target first.
// Keep only groups that single-code-point upper/lower conversions miss, plus dotless ı
// which must stay separate from I. https://www.unicode.org/Public/17.0.0/ucd/CaseFolding.txt
const exceptionalCases = new Map<string, string>();
const groups = `kKK sSſ μµΜ åÅÅ ǆǄǅ ǉǇǈ ǌǊǋ ǳǱǲ ι\u0345Ιι βΒϐ εΕϵ θΘϑϴ κΚϰ πΠϖ ρΡϱ σΣς φΦϕ ωΩΩ
вВᲀ дДᲁ оОᲂ сСᲃ тТᲄᲅ ъЪᲆ ѣѢᲇ ꙋᲈꙊ ṡṠẛ ßẞ ᾀᾈ ᾁᾉ ᾂᾊ ᾃᾋ ᾄᾌ ᾅᾍ ᾆᾎ ᾇᾏ
ᾐᾘ ᾑᾙ ᾒᾚ ᾓᾛ ᾔᾜ ᾕᾝ ᾖᾞ ᾗᾟ ᾠᾨ ᾡᾩ ᾢᾪ ᾣᾫ ᾤᾬ ᾥᾭ ᾦᾮ ᾧᾯ ᾳᾼ ῃῌ ΐΐ ΰΰ ῳῼ ﬆﬅ ı`;
for (const group of groups.split(/\s+/u)) {
  for (const character of group) exceptionalCases.set(character, group);
}

const caseGroup = (character: string) => {
  const group = exceptionalCases.get(character);
  if (group) return group;

  // Keep one code point per alternative. An expansion such as ß → SS would match a single S.
  const lower = character.toLowerCase();
  const upper = character.toUpperCase();
  if (lower === upper || [...lower].length !== 1 || [...upper].length !== 1) return character;
  return lower + upper;
};

const toGlobCharacter = (character: string) => {
  // Keep the existing LIKE wildcards and quote characters special only to GLOB.
  if (character === "%") return "*";
  if (character === "_") return "?";
  if ("*?[".includes(character)) return `[${character}]`;

  const group = caseGroup(character);
  return group === character ? character : `[${group}]`;
};

export const nameContains = (column: Column, query: string) => {
  const pattern = `%${query}%`;
  if (!isPostgresql()) {
    // SQLite LIKE ignores ASCII case only. Even ASCII K and S can match non-ASCII characters.
    if (!/[kKsS]|\P{ASCII}/u.test(query)) return like(column, pattern);
    return sql`${column} GLOB ${Array.from(pattern, toGlobCharacter).join("")}`;
  }

  // PostgreSQL ILIKE depends on the database locale and can miss e.g. final sigma.
  // Translate only the variants in this query, leaving LIKE's wildcards and escaping intact.
  const replacements = new Map<string, string>();
  for (const character of query) {
    const [target, ...variants] = caseGroup(character);
    if (!target) continue;
    for (const variant of variants) replacements.set(variant, target);
  }
  if (replacements.size === 0) return like(column, pattern);
  const from = [...replacements.keys()].join("");
  const to = [...replacements.values()].join("");
  const folded = Array.from(pattern, (character) => replacements.get(character) ?? character).join("");
  return like(sql`translate(${column}, ${from}, ${to})`, folded);
};
