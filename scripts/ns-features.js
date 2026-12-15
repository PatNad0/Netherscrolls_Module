/* Native feature rolls and resources. Foundry owns consumption and rest updates. */
import "./ns-effects.js";
import { createNativeFeatureFormulas } from "./features/formulas.js";
import { createNativeFeatureActivities } from "./features/activities.js";
import { createNativeFeatureTransformations } from "./features/transformations.js";
import { createNativeFeatureTranslation } from "./features/translation.js";
import { createNativeFeatureResources } from "./features/resources.js";

/** Assemble the existing public API while keeping each responsibility in its own private scope. */
function initializeNetherscrollsFeatures() {
  const formulas = createNativeFeatureFormulas();
  const transformations = createNativeFeatureTransformations(formulas);
  const activities = createNativeFeatureActivities({ ...formulas, ...transformations });
  const translation = createNativeFeatureTranslation({
    ...formulas,
    ...activities,
    ...transformations,
  });
  const resources = createNativeFeatureResources({ ...formulas, ...activities });

  const { NS, definition, formula, maximum, pick, uses } = formulas;
  const { build } = activities;
  const { translateItem } = translation;
  const { identity, initializeActor } = resources;

  NS.features = {
    pick,
    formula,
    maximum,
    uses,
    build,
    translateItem,
    identity,
    initializeActor,
    definition,
  };
}

initializeNetherscrollsFeatures();
