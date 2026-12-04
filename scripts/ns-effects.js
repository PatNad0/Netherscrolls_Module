/* Translate effect definitions for transfer between Netherscrolls and Foundry. */
import { createEffectDefinitions } from "./effects/definitions.js";
import { createEffectFormulaLanguage } from "./effects/formulas.js";
import { createEffectStatRules } from "./effects/stats.js";
import { createEffectResolver } from "./effects/resolver.js";
import { createEffectTranslation } from "./effects/translation.js";
import { createEffectDocuments } from "./effects/documents.js";

/** Assemble the existing public API while keeping each responsibility in its own private scope. */
function initializeNetherscrollsEffects() {
  const definitions = createEffectDefinitions();
  const formulas = createEffectFormulaLanguage(definitions);
  const stats = createEffectStatRules(definitions);
  const resolver = createEffectResolver({ ...definitions, ...formulas, ...stats });
  const translation = createEffectTranslation({ ...definitions, ...formulas, ...stats });
  const documents = createEffectDocuments({ ...definitions, ...stats, ...translation });

  const {
    ABILITIES,
    FILTERS,
    FUNCTIONS,
    MODULE,
    MOVEMENT,
    SENSES,
    SKILLS,
    TOOLS,
    TRAIT_GRANTS,
    clone,
    get,
    list,
    number,
    slug,
  } = definitions;
  const {
    bindFeatureReferences,
    featureReference,
    formulaValue,
    hasFeatureReference,
    parseFormula,
    serialize,
  } = formulas;
  const {
    canonicalTarget,
    diceAllowed,
    grantValue,
    hasFilters,
    isGrantStat,
    isModeStat,
    matchesFilters,
    referenceTarget,
    rollMode,
  } = stats;
  const { resolve } = resolver;
  const { foundryFormula, foundryMode, foundryTargets, fromFoundryChange, toFoundryChanges } =
    translation;
  const { createEffect, eligible, stableId, translateItem } = documents;

  globalThis.NetherscrollsEffects = {
    MODULE,
    ABILITIES,
    SKILLS,
    TOOLS,
    FILTERS,
    FUNCTIONS,
    TRAIT_GRANTS,
    MOVEMENT,
    SENSES,
    parseFormula,
    formulaValue,
    serialize,
    featureReference,
    hasFeatureReference,
    bindFeatureReferences,
    canonicalTarget,
    referenceTarget,
    diceAllowed,
    isGrantStat,
    isModeStat,
    grantValue,
    rollMode,
    matchesFilters,
    hasFilters,
    resolve,
    clone,
    get,
    list,
    number,
    slug,
    stableId,
    foundryMode,
    scopedSaveDC: translation.scopedSaveDC,
    referenceToFoundry: translation.nsReferenceToFoundry,
    foundryFormula,
    foundryTargets,
    fromFoundryChange,
    toFoundryChanges,
    createEffect,
    translateItem,
    eligible,
  };
}

initializeNetherscrollsEffects();
