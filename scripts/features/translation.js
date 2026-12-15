import { escapeHtml } from "../core/utils.js";
import { resolveNetherscrollsTransformation } from "../data/transformations.js";
/**
 * Attach native feature definitions to stable item activity records.
 * Reuse matching activities so repeated translation preserves identity and player usage.
 */

/** Create native feature translation. */
function createNativeFeatureTranslation({
  MODULE,
  NS,
  build,
  clone,
  isTransformation,
  transformationEffects,
  uses,
}) {
  /** Reuse authoritative native definitions and reconcile their generated projections with existing item data. */
  function translateItem(item, source) {
    if (!item.system) return;
    const features = (
      Array.isArray(source.features)
        ? source.features
        : source.title || source.featureType
          ? [source]
          : []
    ).map((feature) => resolveNetherscrollsTransformation(feature));
    item.system.activities ??= {};
    features.forEach(
      /** Process each entry while translate item. */ (feature, index) => {
        if (
          !feature.featureType &&
          !feature.usage &&
          !feature.consumption &&
          !isTransformation(feature)
        )
          return;
        const featureId = feature._id ?? feature.id;
        const existing = Object.values(item.system.activities).find(
          /** Find the matching entry while translate item. */ (a) => {
            const flags = a.flags?.netherscrolls;
            return (
              flags &&
              ((featureId &&
                (flags.nativeFeatureId === featureId || flags.featureEffects?.id === featureId)) ||
                (flags.itemFeature && flags.featureIndex === index))
            );
          }
        );
        let id =
          existing?._id ??
          NS.stableId(`native-feature:${source._id ?? source.id}:${featureId ?? index}`);
        while (!existing && item.system.activities[id]) id = NS.stableId(`${id}:next`);
        const native = Object.fromEntries(
          [
            "_id",
            "id",
            "name",
            "title",
            "description",
            "featureType",
            "formula",
            "attackModifier",
            "attackBonus",
            "attackDamage",
            "dc",
            "saveAbility",
            "damage",
            "onSave",
            "usage",
            "consumption",
            "effectApplication",
            "action",
            "level",
            "eligibility",
            "subtype",
            "transformation",
            "activationType",
          ]
            .filter(
              /** Keep entries that satisfy the condition while translate item. */ (k) =>
                feature[k] !== undefined
            )
            .map(/** Transform each entry while translate item. */ (k) => [k, clone(feature[k])])
        );
        if (!featureId) native.sourcePath = `features.${index}`;
        try {
          const scope = {
            classIdentifier: item.flags?.[MODULE]?.parentClassIdentifier,
            total: feature.level ?? 1,
            classLevel: feature.level ?? 1,
          };
          const activity = build(native, existing, scope);
          activity._id = id;
          activity.flags.netherscrolls = {
            ...activity.flags.netherscrolls,
            itemFeature: true,
            featureIndex: index,
            nativeFeatureId: featureId,
          };
          activity.flags[MODULE] = { ...activity.flags[MODULE], nativeFeature: native };
          item.system.activities[id] = activity;
          const formEffects = transformationEffects(native, item, scope);
          if (formEffects.length) {
            const replaced = new Set(formEffects.map((effect) => effect._id));
            item.effects = [
              ...(item.effects ?? []).filter((effect) => !replaced.has(effect._id)),
              ...formEffects,
            ];
          }
          // A lone usage feature (Eldritch Cannon, Spell-Storing Item) shows its uses on the item, like a pool.
          if (feature.usage?.pool || (feature.usage && features.filter((f) => f.usage).length === 1))
            item.system.uses = uses(feature.usage, scope);
        } catch (error) {
          // Keep a valid supplied activity. A library entry may need actor-only
          // values; retain its definition for the final character import pass.
          const activity = existing ?? {
            _id: id, name: feature.name ?? feature.title ?? item.name, type: "utility",
            description: { chatFlavor: "", value: escapeHtml(feature.description ?? "") },
          };
          activity.flags ??= {};
          activity.flags.netherscrolls = { ...activity.flags.netherscrolls, nativeFeatureId: featureId,
            itemFeature: true, featureIndex: index, conversionWarning: error.message };
          activity.flags[MODULE] = { ...activity.flags[MODULE], nativeFeature: native };
          item.system.activities[id] = activity;
        }
      }
    );
  }

  return { translateItem };
}

export { createNativeFeatureTranslation };
