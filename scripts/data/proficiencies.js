/**
 * Translate Netherscrolls weapon, armor, skill, and tool training to D&D5e keys.
 * D&D5e ignores display names such as "Simple weapons", which leaves a character untrained.
 */
import { MODULE_ID } from "../core/constants.js";
import { toTrimmedStringOrNull } from "../core/utils.js";
import {
  NETHERSCROLLS_SKILL_LABELS,
  NETHERSCROLLS_WEAPON_BASE_DATA_BY_NAME,
  SKILL_KEY_TO_NAME,
} from "./catalogs.js";
import {
  applyNetherscrollsTraitAdvancement,
  buildNetherscrollsBackgroundChoices,
  compactNetherscrollsTraitName,
  mergeNetherscrollsCustomTraits,
} from "./languages.js";

const NETHERSCROLLS_WEAPON_GROUPS = { simple: "sim", martial: "mar", sim: "sim", mar: "mar" };
const NETHERSCROLLS_ARMOR_GROUPS = {
  all: ["lgt", "med", "hvy"],
  light: ["lgt"],
  lgt: ["lgt"],
  medium: ["med"],
  med: ["med"],
  heavy: ["hvy"],
  hvy: ["hvy"],
  shield: ["shl"],
  shields: ["shl"],
  shl: ["shl"],
};
// Spellings found in the library that differ from the skill's name.
const NETHERSCROLLS_SKILL_ALIASES = { arcane: "arc", sleightofhands: "slt" };
const NETHERSCROLLS_TOOL_CATEGORIES = {
  art: "alchemist brewer calligrapher carpenter cartographer cobbler cook glassblower jeweler leatherworker mason painter potter smith tinker weaver woodcarver",
  game: "card chess dice dragon",
  music: "bagpipes drum dulcimer flute horn lute lyre panflute shawm viol",
};
const NETHERSCROLLS_VEHICLES = { land: "land", water: "water", sea: "water", air: "air", space: "space" };

// Tools of the Netherscrolls library that D&D5e does not define.
const NETHERSCROLLS_EXTRA_TOOLS = { dragon: { label: "Three-Dragon Ante Set", ability: "wis" } };

/** Add the missing library tools, keeping any that another module already defined. */
function registerNetherscrollsTools() {
  const { tools, toolProficiencies } = globalThis.CONFIG?.DND5E ?? {};
  if (!tools || !toolProficiencies) return;
  for (const [key, { label, ability }] of Object.entries(NETHERSCROLLS_EXTRA_TOOLS)) {
    if (tools[key] || toolProficiencies[key]) continue;
    // D&D5e names a tool after its base item. Without one, the name comes from this list.
    toolProficiencies[key] = label;
    tools[key] = { ability, id: "" };
  }
}

/** Resolve one weapon name to its D&D5e proficiency keys. */
function resolveNetherscrollsWeaponProficiency(name) {
  const compact = compactNetherscrollsTraitName(name);
  const group = NETHERSCROLLS_WEAPON_GROUPS[compact.replace(/weapons?$/, "")];
  if (group) return [group];
  const ids = new Set([
    ...Object.keys(globalThis.CONFIG?.DND5E?.weaponIds ?? {}),
    ...Object.values(NETHERSCROLLS_WEAPON_BASE_DATA_BY_NAME).map((weapon) => weapon.baseItem),
  ]);
  const match = [compact, compact.replace(/s$/, ""), compact.replace(/staves$/, "staff")].find(
    (id) => id && ids.has(id)
  );
  return match ? [match] : [];
}

/** Resolve one armor name to its D&D5e proficiency keys. */
function resolveNetherscrollsArmorProficiency(name) {
  const compact = compactNetherscrollsTraitName(name);
  const config = globalThis.CONFIG?.DND5E ?? {};
  if (config.armorIds?.[compact] || config.shieldIds?.[compact]) return [compact];
  return NETHERSCROLLS_ARMOR_GROUPS[compact.replace(/armou?rs?$/, "")] ?? [];
}

/** Resolve one skill name or abbreviation to its trait key. */
function resolveNetherscrollsSkillProficiency(name) {
  const compact = compactNetherscrollsTraitName(name);
  const key = SKILL_KEY_TO_NAME[compact]
    ? compact
    : (NETHERSCROLLS_SKILL_LABELS[compact] ?? NETHERSCROLLS_SKILL_ALIASES[compact]);
  return key ? [`skills:${key}`] : [];
}

/** Resolve one tool or vehicle name to its full trait keys. */
function resolveNetherscrollsToolProficiency(name) {
  const compact = compactNetherscrollsTraitName(name);
  if (/vehicles?/.test(compact)) {
    const kinds = Object.keys(NETHERSCROLLS_VEHICLES).filter((kind) => compact.includes(kind));
    return [...new Set(kinds.map((kind) => `tool:vehicle:${NETHERSCROLLS_VEHICLES[kind]}`))];
  }
  const stem = (value) => value.toLowerCase().replace(/(supplies|tools|utensils)$/, "");
  const tools = globalThis.NetherscrollsEffects.TOOLS;
  const match = Object.entries(tools).find(
    ([key, [id]]) => id === compact || stem(key) === stem(compact)
  );
  const id = match?.[1][0];
  const configured = globalThis.CONFIG?.DND5E?.tools;
  if (!id || (configured && !configured[id])) return [];
  // Listed beside the categories (see registerNetherscrollsTools), not inside one.
  if (globalThis.CONFIG?.DND5E?.toolProficiencies?.[id]) return [`tool:${id}`];
  const category = Object.keys(NETHERSCROLLS_TOOL_CATEGORIES).find((key) =>
    NETHERSCROLLS_TOOL_CATEGORIES[key].split(" ").includes(id)
  );
  return [category ? `tool:${category}:${id}` : `tool:${id}`];
}

/** Resolve a list of names, collecting the ones without a D&D5e key. */
function resolveNetherscrollsProficiencies(names, resolve, unknown) {
  const keys = new Set();
  for (const name of Array.isArray(names) ? names : []) {
    if (!toTrimmedStringOrNull(name)) continue;
    const matches = resolve(name);
    if (!matches.length) unknown.add(String(name));
    for (const key of matches) keys.add(key);
  }
  return [...keys];
}

/** Store a character's training where the D&D5e sheet and rolls read it. */
function normalizeNetherscrollsCharacterProficiencies(system) {
  for (const [trait, resolve] of [
    ["weaponProf", resolveNetherscrollsWeaponProficiency],
    ["armorProf", resolveNetherscrollsArmorProficiency],
  ]) {
    const stored = system.traits?.[trait];
    if (!Array.isArray(stored?.value)) continue;
    const unknown = new Set();
    stored.value = resolveNetherscrollsProficiencies(stored.value, resolve, unknown);
    stored.custom = mergeNetherscrollsCustomTraits(stored.custom, unknown);
  }
  // The character's `tools` map holds every other tool; vehicles are only listed here.
  const tools = system.traits?.toolProf?.value;
  for (const key of resolveNetherscrollsProficiencies(
    tools,
    resolveNetherscrollsToolProficiency,
    new Set()
  )) {
    if (!key.startsWith("tool:vehicle:")) continue;
    system.tools ??= {};
    system.tools[key.split(":").pop()] = { value: 1 };
  }
}

/** Read older backgrounds, whose tools are a sentence and whose skills are abbreviations. */
function getNetherscrollsLegacyBackgroundNames(value) {
  if (Array.isArray(value)) return value;
  return (toTrimmedStringOrNull(value) ?? "").split(/,|\band\b/i).map((name) => name.trim());
}

/** Let a background dropped on an Actor grant its skills and tools, and offer its choices. */
function applyNetherscrollsBackgroundProficiencies(system, row) {
  for (const [field, prefix, title, resolve] of [
    ["skills", "skills:", "Skill Proficiencies", resolveNetherscrollsSkillProficiency],
    ["tools", "tool:", "Tool Proficiencies", resolveNetherscrollsToolProficiency],
  ]) {
    const unknown = new Set();
    const choice = row?.proficiencyChoices?.[field];
    const toKeys = (names) => resolveNetherscrollsProficiencies(names, resolve, unknown);
    const { choices, hint } = buildNetherscrollsBackgroundChoices(choice, toKeys);
    let names = row?.proficiency?.[field];
    if (!row?.proficiency && !choices.length)
      names = getNetherscrollsLegacyBackgroundNames(row?.proficiencies?.[field]);
    names = (Array.isArray(names) ? names : []).filter((name) => {
      if (field !== "tools" || !/^one type of artisan/i.test(name)) return true;
      choices.push({ count: 1, pool: ["tool:art:*"] });
      return false;
    });
    const grants = toKeys(names);
    if (unknown.size)
      console.warn(
        `${MODULE_ID} | ${row?.name}: ${field} not known to D&D5e were skipped: ${[...unknown].join(", ")}.`
      );
    applyNetherscrollsTraitAdvancement(system, row, {
      key: field,
      prefix,
      title,
      grants,
      choices,
      hint,
      // A proficiency the character already has may be swapped for another of the same kind.
      allowReplacements: true,
    });
  }
}

export {
  applyNetherscrollsBackgroundProficiencies,
  normalizeNetherscrollsCharacterProficiencies,
  registerNetherscrollsTools,
};
