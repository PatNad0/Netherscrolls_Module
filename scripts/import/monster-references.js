/**
 * Bring in the library monsters that imported text shows with "@NSEmbed[monsters.<id>]{Name}".
 * Only missing monsters are requested, so a character never needs the whole monster library.
 */
import { requestNetherscrollsJson } from "../api/client.js";
import {
  NETHERSCROLLS_IMPORT_SELECTION_ENDPOINT,
  getNetherscrollsImportPackCollection,
} from "../core/constants.js";
import { sanitizeNetherscrollsImportResponseImages } from "../data/images.js";
import {
  getItemNetherId,
  getNetherscrollsResponseDataset,
  normalizeNetherscrollsReferenceValue,
} from "../data/references.js";
import { getNetherscrollsTransformationActivities } from "../data/transformations.js";
import { getPackIndexEntries } from "../foundry/collections.js";
import { importNetherscrollsMonsters } from "./monsters.js";
import { netherscrollsLibraryReplacementState } from "./transfer-state.js";

// A few monsters are shown in full. A longer list (Feral's "Beast Form" names every beast it
// offers) shows names only, so it neither fills the sheet nor downloads every monster.
const NETHERSCROLLS_MAX_EMBEDDED_MONSTERS = 3;

// The API accepts at most 100 IDs per selection.
const NETHERSCROLLS_MONSTER_SELECTION_SIZE = 100;

let netherscrollsMonsterFetch = Promise.resolve();

/** List the distinct monsters a text embeds. */
function getNetherscrollsEmbeddedMonsterIds(text) {
  const matches = String(text ?? "").matchAll(/@NSEmbed\[monsters\.([^\]\s]+)\]/gi);
  return [...new Set(Array.from(matches, (match) => match[1]))];
}

/** Tell whether a text names few enough monsters to show their stat blocks. */
function canNetherscrollsTextShowStatBlocks(text) {
  return getNetherscrollsEmbeddedMonsterIds(text).length <= NETHERSCROLLS_MAX_EMBEDDED_MONSTERS;
}

/** Find the library entry a reference points to, without creating a compendium that is absent. */
async function findNetherscrollsReferenceEntry(dataset, id) {
  const pack = game?.packs?.get?.(getNetherscrollsImportPackCollection(dataset));
  if (!pack || pack.visible === false) return null;
  const isMonster = dataset === "monsters";
  const index = await pack.getIndex({
    fields: isMonster
      ? ["flags.netherscrolls.monsterId"]
      : ["flags.netherscrolls.id", "flags.netherscrolls.itemId"],
  });
  const entry = getPackIndexEntries(index).find((candidate) => {
    const candidateId = isMonster
      ? normalizeNetherscrollsReferenceValue(candidate?.flags?.netherscrolls?.monsterId)
      : getItemNetherId(candidate);
    return candidateId != null && String(candidateId) === String(id);
  });
  if (!entry) return null;
  const documentId = entry._id ?? entry.id;
  return {
    name: entry.name,
    uuid: entry.uuid ?? `Compendium.${pack.collection}.${isMonster ? "Actor" : "Item"}.${documentId}`,
  };
}

/** Request and save the monsters that are not in the library yet. Returns how many were added. */
function importNetherscrollsMissingMonsters(ids, { guildId = undefined } = {}) {
  // One at a time: two characters sharing a beast must not both create it.
  const run = netherscrollsMonsterFetch.then(async () => {
    const missing = [];
    for (const id of new Set(ids)) {
      if (!(await findNetherscrollsReferenceEntry("monsters", id))) missing.push(id);
    }
    if (!missing.length) return 0;
    if (netherscrollsLibraryReplacementState.active)
      throw new Error("Wait for the library replacement to finish before fetching monsters.");
    let created = 0;
    for (let offset = 0; offset < missing.length; offset += NETHERSCROLLS_MONSTER_SELECTION_SIZE) {
      const response = await requestNetherscrollsJson(NETHERSCROLLS_IMPORT_SELECTION_ENDPOINT, {
        method: "POST",
        guildId,
        body: { monsters: missing.slice(offset, offset + NETHERSCROLLS_MONSTER_SELECTION_SIZE) },
        operation: "Monster lookup",
      });
      const records = getNetherscrollsResponseDataset(response, "monsters") ?? [];
      if (!records.length) continue;
      await sanitizeNetherscrollsImportResponseImages(records);
      created += (await importNetherscrollsMonsters(records)).created;
    }
    return created;
  });
  // A failed request is reported to its caller and must not block the next one.
  netherscrollsMonsterFetch = run.catch(() => {});
  return run;
}

/** Bring in the monsters shown by a character's items and features, and the forms they offer. */
async function importNetherscrollsCharacterMonsters(items, options = {}) {
  const ids = new Set();
  for (const item of items) {
    const text = item?.system?.description?.value;
    if (!canNetherscrollsTextShowStatBlocks(text)) continue;
    for (const id of getNetherscrollsEmbeddedMonsterIds(text)) ids.add(id);
  }
  for (const { monsterIds } of getNetherscrollsTransformationActivities(items))
    for (const id of monsterIds) ids.add(id);
  return ids.size ? importNetherscrollsMissingMonsters(ids, options) : 0;
}

/** Point each Transform activity at the library monsters it lists. Returns the names still missing. */
async function linkNetherscrollsTransformationForms(actor) {
  const { stableId } = globalThis.NetherscrollsEffects;
  const updates = new Map();
  const unresolved = [];
  for (const { item, activity, monsterIds } of getNetherscrollsTransformationActivities(
    actor.items
  )) {
    const data = activity.toObject?.() ?? activity;
    const profiles = [];
    for (const monsterId of monsterIds) {
      const entry = await findNetherscrollsReferenceEntry("monsters", monsterId);
      const profile = data.profiles.find(({ _id }) => _id === stableId(`form:${monsterId}`));
      if (!entry) unresolved.push(`${item.name} (${monsterId})`);
      profiles.push({
        ...profile,
        name: entry?.name ?? profile.name,
        uuid: entry?.uuid ?? null,
      });
    }
    const itemId = item.id ?? item._id;
    const update = updates.get(itemId) ?? { _id: itemId };
    update[`system.activities.${activity.id ?? activity._id}.profiles`] = profiles;
    updates.set(itemId, update);
  }
  if (updates.size)
    await actor.updateEmbeddedDocuments("Item", [...updates.values()], { render: false });
  return unresolved;
}

export {
  canNetherscrollsTextShowStatBlocks,
  findNetherscrollsReferenceEntry,
  importNetherscrollsCharacterMonsters,
  importNetherscrollsMissingMonsters,
  linkNetherscrollsTransformationForms,
};
