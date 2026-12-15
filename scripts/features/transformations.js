/**
 * Project "transformationFeature" definitions (docs/api/40-transformation-features.md) on D&D5e's
 * Transform activity. D&D5e creates the form, places its token, and restores the character.
 */

// D&D5e keeps the three physical or the three mental scores together, never a single one.
const TRANSFORMATION_ABILITY_GROUPS = {
  physical: ["str", "dex", "con"],
  mental: ["int", "wis", "cha"],
};

const TRANSFORMATION_SIZES = {
  tiny: "tiny",
  small: "sm",
  medium: "med",
  large: "lg",
  huge: "huge",
  gargantuan: "grg",
};

/** Create native feature transformations. */
function createNativeFeatureTransformations({ MODULE, NS, formula, list }) {
  const featureKey = /** Identify a feature in stable IDs. */ (feature) =>
    feature._id ?? feature.id ?? feature.sourcePath ?? feature.title ?? feature.name;

  /** D&D5e copies this to the transformed Actor, which tells effects which form is active. */
  const formKey = /** Handle form key. */ (feature) => `netherscrolls-${featureKey(feature)}`;

  const isTransformation = /** Determine whether transformation. */ (feature) =>
    feature?.subtype === "transformationFeature" &&
    Boolean(feature.transformation?.monsterIds?.length || feature.transformation?.filter);

  const levelOf = /** Handle level of. */ (scope) => scope.classLevel ?? scope.total ?? 1;

  /** Like `formula`, but a table of formulas also follows the character's level. */
  function levelFormula(value, scope) {
    const table = value?.byLevel;
    if (!Array.isArray(table) || table.every((row) => typeof row.value === "number"))
      return formula(value, scope);
    const rows = [...table].sort((a, b) => a.level - b.level);
    const level = NS.referenceToFoundry("class.level", scope);
    // 1 from this row's level on, otherwise 0.
    const reached = rows.map((row) => `min(1, max(0, ${level} - ${row.level - 1}))`);
    return rows
      .map((row, index) => {
        const from = index ? reached[index] : "1";
        const active = index + 1 < rows.length ? `(${from} - ${reached[index + 1]})` : from;
        return `(${formula(row.value, scope)}) * ${active}`;
      })
      .join(" + ");
  }

  /** One profile per listed monster; the import fills in the library documents. */
  function listedProfiles(monsterIds, original) {
    const previous = new Map(list(original.profiles).map((profile) => [profile._id, profile]));
    return monsterIds.map((monsterId) => {
      const _id = NS.stableId(`form:${monsterId}`);
      return {
        _id,
        cr: "",
        level: { min: null, max: null },
        movement: [],
        name: previous.get(_id)?.name ?? "",
        sizes: [],
        types: [],
        uuid: previous.get(_id)?.uuid ?? null,
      };
    });
  }

  /** One profile per level range, because a profile excludes the same speeds at every level. */
  function filterProfiles(feature, scope) {
    const { creatureTypes, maxChallengeRating, movementLevels, sizes } =
      feature.transformation.filter;
    const speeds = Object.entries(movementLevels ?? {});
    const starts = [...new Set([1, ...speeds.map(([, level]) => level)])].sort((a, b) => a - b);
    return starts.map((start, index) => ({
      _id: NS.stableId(`forms:${featureKey(feature)}:${start}`),
      cr: maxChallengeRating == null ? "" : levelFormula(maxChallengeRating, scope),
      level: {
        min: index ? start : null,
        max: index + 1 < starts.length ? starts[index + 1] - 1 : null,
      },
      movement: speeds.filter(([, level]) => level > start).map(([speed]) => speed),
      name: "",
      sizes: list(sizes).map((size) => TRANSFORMATION_SIZES[size] ?? size),
      types: list(creatureTypes),
      uuid: null,
    }));
  }

  /** The activity's duration is information: D&D5e never ends a form by itself. */
  function transformationDuration(duration, scope) {
    const base = { concentration: false, override: false, value: "", special: "" };
    const rest = {
      untilShortRest: "Until a short or long rest",
      untilLongRest: "Until a long rest",
    }[duration?.unit];
    if (!duration || rest) return { ...base, units: "spec", special: rest ?? "Until you revert" };
    return { ...base, units: duration.unit, value: levelFormula(duration.value, scope) };
  }

  /** Rules that apply to this character and that D&D5e's Transform action cannot apply. */
  function transformationNotes(transformation, keepAbilities, scope) {
    const notes = [];
    if (transformation.multiattackLevel > levelOf(scope))
      notes.push(`Multiattack is available from level ${transformation.multiattackLevel}.`);
    for (const abilities of Object.values(TRANSFORMATION_ABILITY_GROUPS)) {
      const kept = abilities.filter((ability) => keepAbilities.includes(ability));
      if (kept.length && kept.length < abilities.length)
        notes.push(`Keep your own ${kept.map((ability) => ability.toUpperCase()).join(" and ")}.`);
    }
    if (transformation.monsterIds?.length && transformation.filter)
      notes.push("Other allowed forms: drag the monster onto your character sheet.");
    return notes;
  }

  /** Replace the activity's roll with D&D5e's Transform action. */
  function prepareTransformActivity(activity, feature, original, scope) {
    const { transformation } = feature;
    const ownHitPoints = transformation.hp === "own";
    const keepAbilities = transformation.keepAbilities ?? TRANSFORMATION_ABILITY_GROUPS.mental;
    const listed = list(transformation.monsterIds);
    const castsSpells = transformation.spellcasting?.level <= levelOf(scope);
    const bonus =
      transformation.armorClassBonus == null
        ? "0"
        : levelFormula(transformation.armorClassBonus, scope);

    activity.type = "transform";
    activity.activation.type ||= feature.activationType ?? "action";
    activity.duration = transformationDuration(transformation.duration, scope);
    activity.range = { ...activity.range, units: "self" };
    activity.target = {
      ...activity.target,
      prompt: false,
      affects: { ...activity.target.affects, type: "self" },
    };
    // Level ranges count the owning class, or the character when the feature has no class.
    activity.visibility = {
      ...activity.visibility,
      identifier: scope.classIdentifier ?? "",
    };
    activity.profiles = listed.length
      ? listedProfiles(listed, original)
      : filterProfiles(feature, scope);
    activity.transform = {
      customize: true,
      formless: false,
      // "" transforms into the listed monsters; "cr" opens the compendium browser.
      mode: listed.length ? "" : "cr",
      preset: "",
    };
    activity.settings = {
      effects: ["origin", "otherOrigin", "background", "class", "feat", "spell"],
      keep: [
        "bio",
        "class",
        "feats",
        "languages",
        "type",
        ...(ownHitPoints ? ["hp", "tempHP"] : []),
        ...(castsSpells ? ["spells"] : []),
        ...Object.entries(TRANSFORMATION_ABILITY_GROUPS)
          .filter(([, abilities]) => abilities.every((ability) => keepAbilities.includes(ability)))
          .map(([group]) => group),
      ],
      merge: ["saves", "skills"],
      // "@source" is the monster; every other reference reads the character.
      minimumAC: bonus === "0" ? "" : `@source.attributes.ac.value + (${bonus})`,
      other: [],
      preset: formKey(feature),
      spellLists: [],
      tempFormula: "",
      transformTokens: true,
    };
    activity.description = {
      ...activity.description,
      chatFlavor: transformationNotes(transformation, keepAbilities, scope).join(" "),
    };
  }

  /**
   * Ability bonuses as effects that apply only in this feature's forms.
   * Conditions need Foundry 14: without them the bonus would also apply to the normal form.
   */
  function transformationEffects(feature, item, scope) {
    if (!isTransformation(feature) || !(globalThis.game?.release?.generation >= 14)) return [];
    return list(feature.transformation.abilityBonuses).map((entry, index) => {
      const conditions = [
        { k: "flags.dnd5e.transformOptions.preset", v: formKey(feature) },
      ];
      if (entry.sizes?.length)
        conditions.push({
          k: "traits.size",
          o: "in",
          v: entry.sizes.map((size) => TRANSFORMATION_SIZES[size] ?? size),
        });
      return {
        _id: NS.stableId(`form-bonus:${featureKey(feature)}:${index}`),
        name: `${item.name} (form)`,
        img: item.img,
        transfer: true,
        disabled: false,
        system: {
          changes: [
            {
              key: `system.abilities.${entry.ability}.value`,
              type: "add",
              value: levelFormula(entry.bonus, scope),
            },
          ],
          conditions: JSON.stringify(conditions),
        },
        // Netherscrolls applies this bonus from the feature itself: it must not be exported.
        flags: { [MODULE]: { importedMechanic: true } },
      };
    });
  }

  return { isTransformation, prepareTransformActivity, transformationEffects };
}

export { createNativeFeatureTransformations };
