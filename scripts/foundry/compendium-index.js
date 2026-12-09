/**
 * Cache service-ID lookups separately from compendium creation and writes.
 * Writers invalidate this index so later character imports cannot reuse stale definitions.
 */
import { MODULE_ID, getNetherscrollsImportPackCollection } from "../core/constants.js";
import { debugNetherscrollsCharacterImport } from "../core/settings.js";
import { getItemNetherId } from "../data/references.js";
import { getPackIndexEntries } from "./collections.js";

const netherscrollsCompendiumDocumentIdCache = new Map();

/** Invalidate compendium document id cache. */
function invalidateNetherscrollsCompendiumDocumentIdCache(typeKey) {
  const collection = getNetherscrollsImportPackCollection(typeKey);
  if (!collection) return;
  netherscrollsCompendiumDocumentIdCache.delete(collection);
  debugNetherscrollsCharacterImport(
    "Invalidated Netherscrolls-id compendium index after library import.",
    {
      typeKey,
      collection,
    }
  );
}

/** Load only the requested library documents, keeping them until a write invalidates the pack. */
async function findNetherscrollsCompendiumDocuments(pack, netherscrollsIds) {
  const found = new Map();
  if (!pack) return found;
  const cacheKey = pack.collection ?? pack.metadata?.id ?? pack.id;
  const cached = netherscrollsCompendiumDocumentIdCache.get(cacheKey) ?? new Map();
  const missing = new Set();
  for (const id of new Set(Array.from(netherscrollsIds, String))) {
    const document = cached.get(id);
    const deleted = document && pack.index?.has && !pack.index.has(document.id);
    if (document && !deleted) found.set(id, document);
    else missing.add(id);
  }
  if (!missing.size) return found;

  const index = await getCompendiumDocumentsByNetherId(pack);
  const localIds = [...missing].map((id) => index.get(id)?.id).filter(Boolean);
  if (!localIds.length) return found;
  const wanted = new Set(localIds);
  for (const document of await pack.getDocuments({ _id__in: localIds })) {
    const id = String(getItemNetherId(document) ?? "");
    if (!missing.has(id) || !wanted.has(document.id ?? document._id)) continue;
    found.set(id, document);
    cached.set(id, document);
  }
  if (cacheKey) netherscrollsCompendiumDocumentIdCache.set(cacheKey, cached);
  return found;
}

/** Load the documents behind compendium UUIDs together; Foundry then resolves each from memory. */
async function preloadNetherscrollsCompendiumUuids(uuids) {
  const idsByPack = new Map();
  for (const uuid of uuids) {
    const match = /^Compendium\.(.+)\.Item\.([^.]+)$/i.exec(String(uuid ?? ""));
    const pack = match ? globalThis.game?.packs?.get?.(match[1]) : null;
    if (!pack?.getDocuments || pack.get?.(match[2])) continue;
    if (!idsByPack.has(pack)) idsByPack.set(pack, new Set());
    idsByPack.get(pack).add(match[2]);
  }
  for (const [pack, ids] of idsByPack) {
    try {
      await pack.getDocuments({ _id__in: [...ids] });
    } catch (error) {
      // Each document is still resolved, and reported, on its own.
      console.warn(`${MODULE_ID} | Unable to preload ${pack.collection}.`, error);
    }
  }
}

/** Retrieve compendium documents by nether id. */
async function getCompendiumDocumentsByNetherId(pack) {
  if (!pack) return new Map();
  const index = await pack.getIndex({
    fields: [
      "flags.netherscrolls.id",
      `flags.${MODULE_ID}.netherscrollsId`,
      "name",
      "img",
      `flags.${MODULE_ID}.lastRev`,
      "type",
      "effects",
    ],
  });
  const documentsById = new Map();
  for (const entry of getPackIndexEntries(index)) {
    const netherscrollsId = getItemNetherId(entry);
    if (netherscrollsId)
      documentsById.set(String(netherscrollsId), { ...entry, id: entry.id ?? entry._id });
  }
  return documentsById;
}

export {
  getCompendiumDocumentsByNetherId,
  findNetherscrollsCompendiumDocuments,
  invalidateNetherscrollsCompendiumDocumentIdCache,
  netherscrollsCompendiumDocumentIdCache,
  preloadNetherscrollsCompendiumUuids,
};
