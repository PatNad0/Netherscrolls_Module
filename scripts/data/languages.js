/**
 * Translate Netherscrolls languages for characters, and turn the language fields of races and
 * backgrounds into D&D5e Trait advancements.
 * The API sends languages beside `foundryItem`, so dropping the Item would otherwise grant none.
 */
import { MODULE_ID } from "../core/constants.js";
import { toNumber, toTrimmedStringOrNull } from "../core/utils.js";
import { buildNetherscrollsTraitAdvancement } from "./advancements.js";

// Languages used by the Netherscrolls library that D&D5e does not define.
const NETHERSCROLLS_EXTRA_LANGUAGES = {
  grung: "Grung",
  kraul: "Kraul",
  leonin: "Leonin",
  loxodon: "Loxodon",
  minotaur: "Minotaur",
  quori: "Quori",
  vedalken: "Vedalken",
};

// English names that differ from the D&D5e key. Labels are also matched, but they are localized.
const NETHERSCROLLS_LANGUAGE_ALIASES = {
  commonsign: "sign",
  commonsignlanguage: "sign",
  deepspeech: "deep",
  thievescant: "cant",
};

/** Reduce a trait name to letters and digits ("Thieves' Cant" and "thieves cant" match). */
function compactNetherscrollsTraitName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** List the configured languages with their full trait keys, without the plain categories. */
function listNetherscrollsLanguages(
  entries = globalThis.CONFIG?.DND5E?.languages,
  prefix = "languages"
) {
  return Object.entries(entries ?? {}).flatMap(([key, data]) => {
    const traitKey = `${prefix}:${key}`;
    const label = typeof data === "string" ? data : data?.label;
    return [
      ...(data?.selectable === false ? [] : [{ key, label, traitKey }]),
      ...listNetherscrollsLanguages(data?.children ?? {}, traitKey),
    ];
  });
}

/** Add the missing library languages, keeping any that another module already defined. */
function registerNetherscrollsLanguages() {
  const languages = globalThis.CONFIG?.DND5E?.languages;
  if (!languages) return;
  const known = new Set(listNetherscrollsLanguages().map((language) => language.key));
  const target = languages.exotic?.children ?? languages;
  for (const [key, label] of Object.entries(NETHERSCROLLS_EXTRA_LANGUAGES)) {
    if (!known.has(key)) target[key] = label;
  }
}

/** Resolve language names to trait keys, reporting the names D&D5e cannot grant. */
function resolveNetherscrollsLanguages(names, languages, unknown) {
  const keys = new Set();
  for (const name of Array.isArray(names) ? names : []) {
    const compact = compactNetherscrollsTraitName(name);
    if (!compact) continue;
    const id = NETHERSCROLLS_LANGUAGE_ALIASES[compact] ?? compact;
    const match =
      languages.find((language) => language.key === id) ??
      languages.find((language) => compactNetherscrollsTraitName(language.label) === compact);
    if (match) keys.add(match.traitKey);
    else unknown.add(String(name));
  }
  return [...keys];
}

/** Add names D&D5e has no key for to a trait's custom text, which is separated by semicolons. */
function mergeNetherscrollsCustomTraits(stored, names) {
  const custom = new Map();
  for (const name of [...String(stored ?? "").split(";"), ...names]) {
    const id = name.trim().toLowerCase();
    if (id && !custom.has(id)) custom.set(id, name.trim());
  }
  return [...custom.values()].join("; ");
}

/**
 * Store a character's languages under the keys the D&D5e sheet shows.
 * Names D&D5e does not know move to the custom field.
 */
function normalizeNetherscrollsCharacterLanguages(traits) {
  const stored = traits?.languages;
  const languages = listNetherscrollsLanguages();
  if (!Array.isArray(stored?.value) || !languages.length) return;
  const unknown = new Set();
  const keys = resolveNetherscrollsLanguages(stored.value, languages, unknown);
  stored.value = [...new Set(keys.map((key) => key.split(":").pop()))];
  stored.custom = mergeNetherscrollsCustomTraits(stored.custom, unknown);
}

/** Read one race language option: `{ count, pool, exclude }`, where `*` offers every language. */
function buildNetherscrollsRaceLanguageChoice(option, grants, languages, unknown) {
  const pool = Array.isArray(option?.pool) ? option.pool : [];
  const excluded = new Set(resolveNetherscrollsLanguages(option?.exclude, languages, unknown));
  const count = Math.trunc(toNumber(option?.count, 1));
  if (!pool.includes("*")) {
    const keys = resolveNetherscrollsLanguages(pool, languages, unknown);
    return { count, pool: keys.filter((key) => !excluded.has(key)) };
  }
  // D&D5e never offers a language the Item already grants, so the open wildcard is enough.
  if ([...excluded].every((key) => grants.includes(key))) return { count, pool: ["languages:*"] };
  return {
    count,
    pool: languages.map((language) => language.traitKey).filter((key) => !excluded.has(key)),
  };
}

/** Detect text that offers every language, such as "Any one language learned from a past host". */
function isNetherscrollsOpenLanguage(name) {
  return /^any\b.*\blanguages?\b/i.test(String(name));
}

/** Read a background choice; each constraint's minimum becomes its own, narrower choice. */
function buildNetherscrollsBackgroundChoices(choice, toKeys) {
  let remaining = Math.trunc(toNumber(choice?.choose, 0));
  if (remaining <= 0) return { choices: [], hint: "" };
  const options = Array.isArray(choice.options) ? choice.options : [];
  const open = options.filter(isNetherscrollsOpenLanguage);
  let pool = open.length ? ["languages:*"] : toKeys(options);
  const choices = [];
  const hints = [toTrimmedStringOrNull(choice.note), ...open.map((text) => `${text}.`)];
  for (const constraint of Array.isArray(choice.constraints) ? choice.constraints : []) {
    const subset = toKeys(constraint?.options);
    const min = Math.min(remaining, Math.max(0, Math.trunc(toNumber(constraint?.min, 0))));
    const max = toNumber(constraint?.max, subset.length);
    if (min && subset.length) {
      choices.push({ count: min, pool: subset });
      remaining -= min;
    }
    // Once the subset's maximum is used, the other picks come from the remaining options.
    if (max <= min) pool = pool.filter((key) => !subset.includes(key));
    // D&D5e cannot enforce any other maximum, so the player is told.
    else if (max < min + remaining)
      hints.push(`Choose at most ${max} of: ${constraint.options.join(", ")}.`);
  }
  return {
    choices: [...choices, { count: remaining, pool }],
    hint: hints.filter(Boolean).join(" "),
  };
}

/** Put the languages of a race or background on its Item. */
function applyNetherscrollsLanguageAdvancement(system, row, typeKey) {
  const languages = listNetherscrollsLanguages();
  if (!languages.length) return;
  const unknown = new Set();
  const toKeys = (names) => resolveNetherscrollsLanguages(names, languages, unknown);
  let grants = [];
  let choices = [];
  let hint = "";
  if (typeKey === "races") {
    grants = toKeys(row?.languages);
    choices = (Array.isArray(row?.language_options) ? row.language_options : []).map((option) =>
      buildNetherscrollsRaceLanguageChoice(option, grants, languages, unknown)
    );
  } else if (typeKey === "backgrounds") {
    const names = row?.proficiency?.languages;
    const granted = Array.isArray(names) ? names : [];
    const open = granted.filter(isNetherscrollsOpenLanguage);
    grants = toKeys(granted.filter((name) => !open.includes(name)));
    ({ choices, hint } = buildNetherscrollsBackgroundChoices(
      row?.proficiencyChoices?.languages,
      toKeys
    ));
    // Each open entry is one free pick; its text tells the player what to pick.
    choices.push(...open.map(() => ({ count: 1, pool: ["languages:*"] })));
    hint = [hint, ...open.map((text) => `${text}.`)].filter(Boolean).join(" ");
  }
  if (unknown.size)
    console.warn(
      `${MODULE_ID} | ${row?.name}: languages not known to D&D5e were skipped: ${[...unknown].join(", ")}.`
    );
  applyNetherscrollsTraitAdvancement(system, row, {
    key: "languages",
    prefix: "languages:",
    title: "Languages",
    grants,
    choices,
    hint,
  });
}

/** Determine whether an advancement only handles traits with this key prefix. */
function isNetherscrollsTraitAdvancement(entry, prefix) {
  if (entry?.type !== "Trait") return false;
  const { grants = [], choices = [] } = entry.configuration ?? {};
  const keys = [...grants, ...choices.flatMap((choice) => choice.pool ?? [])];
  return keys.length > 0 && keys.every((key) => String(key).startsWith(prefix));
}

/**
 * Put one first-level Trait advancement on a race or background Item.
 * Preserved Foundry races carry a language step with somebody's old picks in it. It is replaced
 * under its own id, because updating a document merges advancements and would keep the old one.
 */
function applyNetherscrollsTraitAdvancement(
  system,
  row,
  { key, prefix, title, grants, choices, hint, allowReplacements = false }
) {
  const usable = choices
    .filter((choice) => choice.count > 0 && choice.pool.length)
    .map((choice) =>
      choice.pool.some((entry) => entry.endsWith(":*"))
        ? choice
        : { ...choice, count: Math.min(choice.count, choice.pool.length) }
    );
  if (!grants.length && !usable.length) return;
  const advancement = buildNetherscrollsTraitAdvancement(row, {
    key,
    level: 0,
    title,
    grants,
    choices: usable,
    hint,
  });
  advancement.configuration.allowReplacements = allowReplacements;
  // D&D5e skips an advancement whose picks are already filled in.
  advancement.value = { chosen: [] };
  const isList = Array.isArray(system.advancement);
  const entries = isList
    ? system.advancement.map((entry) => [entry?._id, entry])
    : Object.entries(system.advancement ?? {});
  const existing = entries.filter(([, entry]) => isNetherscrollsTraitAdvancement(entry, prefix));
  const id = existing[0]?.[0] ?? advancement._id;
  const kept = entries.filter((entry) => !existing.includes(entry));
  kept.push([id, { ...advancement, _id: id }]);
  system.advancement = isList ? kept.map(([, entry]) => entry) : Object.fromEntries(kept);
}

export {
  applyNetherscrollsLanguageAdvancement,
  applyNetherscrollsTraitAdvancement,
  buildNetherscrollsBackgroundChoices,
  compactNetherscrollsTraitName,
  mergeNetherscrollsCustomTraits,
  normalizeNetherscrollsCharacterLanguages,
  registerNetherscrollsLanguages,
};
