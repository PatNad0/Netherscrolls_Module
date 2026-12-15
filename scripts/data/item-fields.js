/**
 * Apply fields shared by item, feature, and spell conversions.
 * Imported provenance and authoritative effects must be consistent across all library types.
 */
import { MODULE_ID } from "../core/constants.js";
import { duplicateNetherscrollsData, toNumber, toTrimmedStringOrNull } from "../core/utils.js";
import {
  isNetherscrollsTextRepeated,
  removeNetherscrollsRepeatedFeatureText,
  stripNetherscrollsHtmlTags,
} from "./descriptions.js";
import { normalizeNetherscrollsReferenceValue } from "./references.js";
import { buildNetherscrollsSpellSource } from "./spell-fields.js";

/** Normalize item uses. */
function normalizeNetherscrollsItemUses(source) {
  const uses = source?.system?.uses ?? source?.uses ?? {};
  return {
    spent: Math.max(0, toNumber(uses.spent, 0)),
    max: toTrimmedStringOrNull(uses.max) ?? "",
    recovery: Array.isArray(uses.recovery) ? uses.recovery : [],
  };
}

/** Build item source. */
function buildNetherscrollsItemSource(sourceName, source = {}) {
  return buildNetherscrollsSpellSource(sourceName, source);
}

/** Retrieve system value. */
function getNetherscrollsSystemValue(source, key) {
  return source?.system?.[key] ?? source?.[key];
}

/** Normalize activities. */
function normalizeNetherscrollsActivities(source) {
  const activities = getNetherscrollsSystemValue(source, "activities") ?? source?.foundryActivities;
  return activities && typeof activities === "object" && !Array.isArray(activities)
    ? activities
    : {};
}

// Older payloads repeat the structured damage type on the dice themselves.
// Keep the arithmetic and the part's type intact for D&D5e's formula field.
function normalizeNetherscrollsActivityDamage(item) {
  for (const activity of Object.values(item?.system?.activities ?? {})) {
    if (!Array.isArray(activity?.damage?.parts)) continue;
    for (const part of activity.damage.parts) {
      const formula = part?.custom?.formula;
      if (typeof formula !== "string" || !formula.includes("[") || part.types?.length !== 1)
        continue;
      const cleaned = formula.replace(/(?<![\w.@])(\d*d\d+)\[([a-z]+)\]/gi, (term, dice, type) =>
        type.toLowerCase() === part.types[0] ? dice : term
      );
      if (!cleaned.includes("[") && !cleaned.includes("]")) part.custom.formula = cleaned;
    }
  }
}

// The API describes every basic weapon attack with this sentence instead of the weapon's own text.
const NETHERSCROLLS_GENERIC_ATTACK_TEXT =
  /^ordinary weapon attack\. ability and magical bonus apply once\b/i;

// The item's description is the one place for its text: D&D5e's chat card falls back to it when an
// activity has none. Empty every other field that only says the same thing again.
function removeNetherscrollsRepeatedText(item) {
  const description = item?.system?.description;
  if (description?.value)
    description.value = removeNetherscrollsRepeatedFeatureText(description.value);
  const itemText = description?.value ?? "";
  if (description?.chat && isNetherscrollsTextRepeated(description.chat, itemText))
    description.chat = "";

  for (const activity of Object.values(item?.system?.activities ?? {})) {
    const text = activity?.description;
    if (!text || typeof text !== "object") continue;
    for (const field of ["value", "chatFlavor"]) {
      if (!text[field]) continue;
      const others = field === "value" ? [itemText] : [itemText, text.value];
      if (
        NETHERSCROLLS_GENERIC_ATTACK_TEXT.test(stripNetherscrollsHtmlTags(text[field])) ||
        others.some((other) => isNetherscrollsTextRepeated(text[field], other))
      )
        text[field] = "";
    }
    // A summary of the spell's own "This spell has no effect on undead or constructs."
    if (/^restriction: unaffected:/i.test(text.chatFlavor ?? "") && /\bno effect on\b/i.test(itemText))
      text.chatFlavor = "";
  }

  for (const effect of Array.isArray(item?.effects) ? item.effects : []) {
    // Effects built from Netherscrolls bonuses describe the modifier itself, not the item.
    if (!effect?.description || effect.flags?.netherscrolls?.nativeEffect) continue;
    if (isNetherscrollsTextRepeated(effect.description, itemText)) effect.description = "";
  }
}

/** Determine whether object entries. */
function hasNetherscrollsObjectEntries(value) {
  return Boolean(
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length
  );
}

/** Sanitize formula count. */
function sanitizeNetherscrollsFormulaCount(value) {
  const raw = toTrimmedStringOrNull(value);
  if (!raw) return "";
  if (/\d+d\d+/i.test(raw)) return "";
  const allowed = /^(?:\d+(?:\.\d+)?|@[a-z_][\w.]*|[+\-*/%()\s])+$/i;
  return allowed.test(raw) ? raw : "";
}

/** Sanitize target data. */
function sanitizeNetherscrollsTargetData(target) {
  if (!target || typeof target !== "object") return target;
  const sanitized = duplicateNetherscrollsData(target);
  sanitized.affects = sanitized.affects ?? {};
  sanitized.affects.count = sanitizeNetherscrollsFormulaCount(sanitized.affects.count);
  if (sanitized.template && typeof sanitized.template === "object") {
    sanitized.template.count = sanitizeNetherscrollsFormulaCount(sanitized.template.count);
  }
  return sanitized;
}

/** Sanitize activity targets. */
function sanitizeNetherscrollsActivityTargets(activities) {
  if (!activities || typeof activities !== "object" || Array.isArray(activities)) return activities;
  for (const activity of Object.values(activities)) {
    if (activity?.target && typeof activity.target === "object") {
      activity.target = sanitizeNetherscrollsTargetData(activity.target);
    }
  }
  return activities;
}

/** Retrieve native effect key. */
function getNetherscrollsNativeEffectKey(effect) {
  const flags = effect?.flags?.netherscrolls;
  if (flags?.generatedFeatureEffect && flags.nativeEffect) {
    const native = flags.nativeEffect;
    return [
      flags.sourceId ?? "",
      flags.featureId ?? "",
      native._id ?? native.id ?? native.stat,
    ].join(":");
  }
  return effect?.flags?.[MODULE_ID]?.effectKey ?? null;
}

/** Build authoritative item effects. */
function buildNetherscrollsAuthoritativeItemEffects(documentData, source, sourceId) {
  return globalThis.NetherscrollsEffects.translateItem(documentData, source, sourceId);
}

/** Persist provenance and authoritative effect definitions together for later reconciliation and export. */
function applyNetherscrollsImportFlags(documentData, source, netherscrollsId) {
  normalizeNetherscrollsActivityDamage(documentData);
  documentData.effects = buildNetherscrollsAuthoritativeItemEffects(
    documentData,
    source,
    netherscrollsId
  );

  if (!netherscrollsId) {
    removeNetherscrollsRepeatedText(documentData);
    return;
  }
  documentData.flags = documentData.flags ?? {};
  documentData.flags.netherscrolls = {
    ...(documentData.flags.netherscrolls ?? {}),
    id: netherscrollsId,
  };
  documentData.flags[MODULE_ID] = {
    ...(documentData.flags[MODULE_ID] ?? {}),
  };

  const lastRev = normalizeNetherscrollsReferenceValue(source?.lastRev);
  if (lastRev) documentData.flags[MODULE_ID].lastRev = lastRev;
  if (Array.isArray(source?.tags)) documentData.flags[MODULE_ID].tags = source.tags;
  if (Array.isArray(source?.ability)) documentData.flags[MODULE_ID].ability = source.ability;
  if (Array.isArray(source?.classes)) documentData.flags[MODULE_ID].classes = source.classes;
  if (source?.demifeat != null) documentData.flags[MODULE_ID].demifeat = Boolean(source.demifeat);
  if (source?.isHomebrew != null)
    documentData.flags[MODULE_ID].isHomebrew = Boolean(source.isHomebrew);
  globalThis.NetherscrollsEffects.features.translateItem(documentData, source);
  removeNetherscrollsRepeatedText(documentData);
}

/** Rebuild old compendium projections on the owned copy, keeping activity effect IDs. */
function prepareNetherscrollsItemEffects(item, character = null, levels = { classes: {} }) {
  const NS = globalThis.NetherscrollsEffects;
  const scope = { ...levels, ...NS.foundry.ownerScope(item, levels) };
  item.effects = (item.effects ?? []).map(effect => {
    const flags = effect.flags?.netherscrolls;
    const old = effect.flags?.[MODULE_ID];
    const entry = flags?.nativeEffect ?? old?.nativeActiveBonus;
    if (!entry?.stat) return effect;
    const application = flags?.effectApplication ??
      { mode: effect.transfer === false ? "activated" : "passive" };
    const converted = NS.createEffect(entry, {
      sourceId: flags?.sourceId ?? item.flags?.netherscrolls?.id,
      featureId: flags?.featureId,
      projection: effect,
      name: effect.name,
      application,
      scope: { ...scope, ownedCharacter: Boolean(character) && application.mode !== "activated" },
    });
    if (old?.proficiencyFeature && /^(skills|savingThrows|tools)\.[^.]+\.prof(?:\.totalOverride)?$/.test(entry.stat) &&
        (character?.featureSelectionState || character?.featureSelectionGrants?.some(
          grant => grant.featureId === flags?.featureId && grant.type === "proficiency"
        ))) converted.disabled = true;
    return converted;
  });

  const mechanic = item.flags?.[MODULE_ID]?.nativeMechanics;
  if (!mechanic) return;
  // Prefer a system-authored effect if this feature already has one for the mechanic.
  const changes = item.effects.flatMap(effect => effect.system?.changes ?? effect.changes ?? []);
  let change;
  if (mechanic.type === "jackOfAllTrades") {
    change = { key: "flags.dnd5e.jackOfAllTrades", mode: 5, value: "true" };
  } else if (mechanic.type === "unarmoredDefense") {
    const calc = { wis: "unarmoredMonk", con: "unarmoredBarb", cha: "unarmoredBard" }[mechanic.ability];
    if (calc) change = globalThis.CONFIG?.DND5E?.armorClasses?.unarmored
      ? { key: "system.attributes.ac.calcs", mode: 2, value: calc }
      : { key: "system.attributes.ac.calc", mode: 5, value: calc };
  } else if (mechanic.type === "auraOfProtection" && globalThis.CONFIG?.DND5E?.activeEffectChangeTypes?.["dnd5e.bonus"]) {
    change = { key: "save", type: "dnd5e.bonus", value: "max(1, @abilities.cha.mod)",
      conditions: JSON.stringify([{ k: "attributes.hp.value", o: "gt", v: 0 },
        { o: "NOT", v: { k: "statuses.unconscious", v: 1 } },
        { o: "NOT", v: { k: "statuses.dead", v: 1 } }]) };
  }
  if (!change || changes.some(row => row.key === change.key && row.value === change.value)) return;
  const id = NS.stableId(`mechanic:${mechanic.type}`);
  if (item.effects.some(effect => effect._id === id)) return;
  item.effects.push({ _id: id, name: item.name, transfer: true, changes: [change],
    flags: { [MODULE_ID]: { importedMechanic: true } } });
}

/** Build portable active effects. */
function buildNetherscrollsPortableActiveEffects(source, { excludedIds = null } = {}) {
  const entries = Array.isArray(source?.effects)
    ? source.effects
    : Array.isArray(source?.activeBonuses)
      ? source.activeBonuses
      : (source?.activeEffects ?? []);
  const excluded = new Set(excludedIds ?? []);
  const seen = new Set();
  return entries
    .filter(
      /** Keep entries that satisfy the condition while build portable active effects. */ (
        entry
      ) => {
        const key =
          entry?._id ?? `${entry?.stat}:${entry?.grant ?? entry?.bonus}:${entry?.source ?? ""}`;
        if (!entry?.stat || excluded.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      }
    )
    .map(
      /** Transform each entry while build portable active effects. */ (entry) =>
        globalThis.NetherscrollsEffects.createEffect(entry, {
          sourceId: source?._id ?? source?.id ?? "",
          actor: true,
          scope: { ownedCharacter: true },
        })
    );
}

export {
  applyNetherscrollsImportFlags,
  buildNetherscrollsItemSource,
  buildNetherscrollsPortableActiveEffects,
  getNetherscrollsNativeEffectKey,
  hasNetherscrollsObjectEntries,
  normalizeNetherscrollsActivities,
  normalizeNetherscrollsActivityDamage,
  normalizeNetherscrollsItemUses,
  prepareNetherscrollsItemEffects,
  removeNetherscrollsRepeatedText,
  sanitizeNetherscrollsActivityTargets,
  sanitizeNetherscrollsFormulaCount,
  sanitizeNetherscrollsTargetData,
};
