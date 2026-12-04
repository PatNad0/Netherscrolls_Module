/* Read Foundry documents during import and export. Character gameplay belongs to D&D5e. */
import "./ns-effects.js";
import { createFoundryEffectSupport } from "./effects/foundry/support.js";
import { createFoundryEffectCollection } from "./effects/foundry/collection.js";
import { createFoundryEffectSource } from "./effects/foundry/source.js";
import { createFoundryEffectState } from "./effects/foundry/state.js";
import { createFoundryEffectExport } from "./effects/foundry/export.js";

const support = createFoundryEffectSupport();
const collection = createFoundryEffectCollection(support);
const source = createFoundryEffectSource({ ...support, ...collection });
const state = createFoundryEffectState({ ...support, ...collection, ...source });

support.NS.foundry = {
  hasNative: support.hasNative,
  levelsOf: collection.levelsOf,
  ownerScope: collection.ownerScope,
  collectState: state.collectState,
  ...createFoundryEffectExport({ ...support, ...collection, ...source, ...state }),
};
