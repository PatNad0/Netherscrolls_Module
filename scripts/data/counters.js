import { MODULE_ID } from "../core/constants.js";

// A missing value must not clear the remote balance. Explicit zero is a real update.
function getNetherscrollsCounterFlags(actorFlags, character = null) {
  const meaning = actorFlags?.meaning ?? actorFlags?.sense ?? character?.meaning;
  const rations = actorFlags?.rations ?? character?.currency?.rations;
  return {
    ...(Number.isSafeInteger(meaning) && meaning >= 0 ? { meaning } : {}),
    ...(Number.isSafeInteger(rations) ? { rations } : {}),
  };
}

// Characters imported before the API sent this setting have no value. Only an explicit false hides Meaning.
function isNetherscrollsMeaningEnabled(actor) {
  const character = actor.flags?.[MODULE_ID]?.nativeCharacter;
  return Boolean(character) && character.meaningEnabled !== false;
}

function getNetherscrollsMeaning(actor) {
  const flags = actor.flags?.[MODULE_ID];
  const link = actor.flags?.netherscrolls;
  return link?.meaning ?? link?.sense ?? flags?.meaning ?? flags?.nativeCharacter?.meaning ??
    actor.system?.meaning;
}

function getNetherscrollsRationOwner(actor) {
  const flags = actor.flags?.[MODULE_ID];
  const original = flags?.nativeCharacter;
  return actor.flags?.netherscrolls?.characterId ??
    (flags?.importedDuplicate ? (original?._id ?? original?.id ?? "") : "");
}

function isNetherscrollsRationStack(item, actor) {
  const flags = item.flags?.[MODULE_ID];
  if (!flags?.nativeRations) return false;
  if (!flags.characterId && flags.localActorId) return flags.localActorId === (actor.id ?? actor._id);
  return (flags.characterId ?? "") === getNetherscrollsRationOwner(actor);
}

function getNetherscrollsRationCount(actor) {
  const count = actor.flags?.netherscrolls?.rations;
  if (count != null) return count;
  // Only older imports represented this balance with module-owned stacks.
  const flags = actor.flags?.[MODULE_ID];
  const stacks = Array.from(actor.items ?? []).filter((item) => isNetherscrollsRationStack(item, actor));
  if (!stacks.length && !flags?.rationsImported)
    return flags?.nativeEffectState?.currency?.rations ?? flags?.nativeCharacter?.currency?.rations ??
      actor.system?.currency?.rations;
  return stacks.reduce((total, item) => total + Number((item._source ?? item).system.quantity), 0);
}

async function saveNetherscrollsCounter(actor, key, value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Enter a non-negative whole number.");
  if (key !== "meaning" && key !== "rations") throw new Error("Unknown resource.");
  if (key === "meaning" && !isNetherscrollsMeaningEnabled(actor))
    throw new Error("Meaning is disabled for this campaign.");
  return actor.update({ [`flags.netherscrolls.${key}`]: value });
}

export {
  getNetherscrollsCounterFlags,
  getNetherscrollsMeaning,
  getNetherscrollsRationCount,
  isNetherscrollsMeaningEnabled,
  isNetherscrollsRationStack,
  saveNetherscrollsCounter,
};
