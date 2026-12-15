/**
 * Read the transformation a feature defines, including class data that still uses the actions
 * Netherscrolls is retiring (docs/api/40-transformation-features.md, "Conversion").
 */
import { toTrimmedStringOrNull } from "../core/utils.js";

// The documented replacements of `action.type: "wildShape"` and `"feralForm"`.
const NETHERSCROLLS_WILD_SHAPE = {
  filter: {
    creatureTypes: ["beast"],
    maxChallengeRating: {
      byLevel: [
        { level: 2, value: 0.25 },
        { level: 4, value: 0.5 },
        { level: 8, value: 1 },
      ],
    },
    movementLevels: { swim: 4, fly: 8 },
  },
  hp: "form",
  keepAbilities: ["int", "wis", "cha"],
  duration: { unit: "hour", value: "floor(class.level / 2)" },
  spellcasting: { level: 18, materialLevel: 20 },
};
const NETHERSCROLLS_FERAL_FORM = {
  hp: "own",
  keepAbilities: ["str", "dex", "con", "int", "wis", "cha"],
  armorClassBonus: {
    byLevel: [
      { level: 1, value: 0 },
      { level: 6, value: "abilities.dex.mod" },
    ],
  },
  abilityBonuses: [
    {
      ability: "str",
      bonus: {
        byLevel: [
          { level: 1, value: 0 },
          { level: 6, value: 3 },
        ],
      },
      sizes: ["medium", "large", "huge", "gargantuan"],
    },
  ],
  multiattackLevel: 5,
};

/** Read the monster a title links: "@NS[monsters.<id>]{Giant Owl}". */
function getNetherscrollsLinkedMonsterId(title) {
  return /@NS\[monsters\.([^\]\s]+)\]/i.exec(String(title ?? ""))?.[1] ?? null;
}

/** Build the definition a retired action stands for, or null. */
function getNetherscrollsRetiredTransformation(feature) {
  if (feature.action?.type === "wildShape") return NETHERSCROLLS_WILD_SHAPE;
  if (feature.action?.type !== "feralForm") return null;
  const monsterId = getNetherscrollsLinkedMonsterId(feature.title ?? feature.name);
  return monsterId ? { monsterIds: [monsterId], ...NETHERSCROLLS_FERAL_FORM } : null;
}

/**
 * Netherscrolls does not store the action a transformation takes, only says it in the text. An
 * option has no text of its own: the class feature that lists the options says it.
 */
function isNetherscrollsBonusActionTransformation(feature, parentFeature, classSource) {
  const siblings = parentFeature
    ? (classSource?.classFeatures ?? []).filter(
        (entry) => entry?.choiceType && entry.choiceType === parentFeature.choiceType
      )
    : [];
  return [feature, parentFeature, ...siblings].some((source) =>
    /\b(?:transform|wild shape)\b[^.]*\bas a bonus action\b/i.test(
      `${source?.description ?? ""} ${source?.descriptionHtml ?? ""}`
    )
  );
}

/** Add what the conversion to a D&D5e Transform activity needs. Other features are unchanged. */
function resolveNetherscrollsTransformation(feature, { parentFeature, classSource } = {}) {
  if (!feature || typeof feature !== "object" || feature.activationType) return feature;
  const transformation =
    feature.subtype === "transformationFeature"
      ? feature.transformation
      : getNetherscrollsRetiredTransformation(feature);
  if (!transformation) return feature;
  return {
    ...feature,
    subtype: "transformationFeature",
    transformation,
    activationType: isNetherscrollsBonusActionTransformation(feature, parentFeature, classSource)
      ? "bonus"
      : "action",
  };
}

/** List the monsters the transformations on these items name. */
function getNetherscrollsTransformationActivities(items) {
  const rows = [];
  for (const item of items) {
    const activities = item?.system?.activities;
    for (const activity of activities?.values?.() ?? Object.values(activities ?? {})) {
      const monsterIds =
        globalThis.NetherscrollsEffects.features.definition(activity)?.transformation?.monsterIds;
      if (activity.type === "transform" && monsterIds?.length)
        rows.push({ item, activity, monsterIds: monsterIds.map(String) });
    }
  }
  return rows;
}

/** D&D5e transforms by creating a second Actor that copies the character's Netherscrolls link. */
function isNetherscrollsTransformedActor(actor) {
  return actor?.flags?.dnd5e?.isPolymorphed === true;
}

/** Explain why a transformed Actor cannot be transferred. */
function getNetherscrollsTransformedActorMessage(actor) {
  const name = toTrimmedStringOrNull(actor?.name) ?? "This character";
  return `${name} is transformed. Use "Restore Transformation" first, then try again.`;
}

export {
  getNetherscrollsTransformationActivities,
  getNetherscrollsTransformedActorMessage,
  isNetherscrollsTransformedActor,
  resolveNetherscrollsTransformation,
};
