/**
 * Resolve character item references against the managed library.
 * Missing or stale definitions are refreshed before owned actor copies are constructed.
 */
import { netherscrollsCharacterSelectionRefreshes } from "../api/cache.js";
import { getNetherscrollsRequestGuildId, requestNetherscrollsJson } from "../api/client.js";
import {
  MODULE_ID,
  NETHERSCROLLS_CHARACTER_SELECTION_CACHE_TTL_MS,
  NETHERSCROLLS_DEFAULT_IMAGE,
  NETHERSCROLLS_IMPORT_IMAGE,
  NETHERSCROLLS_IMPORT_SELECTION_ENDPOINT,
} from "../core/constants.js";
import { debugNetherscrollsCharacterImport, getNetherscrollsApiKey } from "../core/settings.js";
import {
  buildNetherscrollsStableId,
  duplicateNetherscrollsData,
  escapeHtml,
  reportNetherscrollsTransferItemError,
  toTrimmedStringOrNull,
} from "../core/utils.js";
import {
  getNetherscrollsCharacterItemDataset,
  getNetherscrollsCharacterSourceId,
  prepareNetherscrollsCharacterActorItemData,
} from "../data/character-items.js";
import {
  getNetherscrollsClassFeatureItemDescriptors,
  getNetherscrollsSubclasses,
} from "../data/class-features.js";
import {
  isNetherscrollsUnresolvedImageKey,
  sanitizeNetherscrollsImportResponseImages,
} from "../data/images.js";
import {
  getNetherscrollsFoundryItemPayload,
  getNetherscrollsResponseDataset,
  getNetherscrollsSourceId,
  isNetherscrollsDeleted,
  normalizeNetherscrollsReferenceValue,
} from "../data/references.js";
import {
  findNetherscrollsCompendiumDocuments,
  getCompendiumDocumentsByNetherId,
  invalidateNetherscrollsCompendiumDocumentIdCache,
} from "../foundry/compendium-index.js";
import { getNetherscrollsImportPack } from "../foundry/compendiums.js";
import { applyNetherscrollsImportResponse } from "./library.js";

/** Finish resolving the character's library dependencies before constructing owned item data. */
async function resolveNetherscrollsCharacterItemSources(
  sources,
  { onProgress = null, guildId = undefined, force = false } = {}
) {
  const items = [];
  const failures = [];
  let fetched = 0;
  try {
    fetched = await importMissingNetherscrollsCharacterDocuments(sources, { guildId, force });
  } catch (error) {
    if ([401, 403].includes(error?.status) || error?.netherscrollsWriteFailure) throw error;
    reportNetherscrollsTransferItemError("Library lookup", error);
  }
  // Resolve non-embedded class-feature references first. A targeted feature
  // import can refresh its parent class/subclass feature UUIDs before those
  // class documents are copied into the Actor.
  const orderedSources = [
    ...sources.filter(
      /** Keep entries that satisfy the condition while resolve character item sources. */ (
        descriptor
      ) => descriptor.dataset === "classFeatures"
    ),
    ...sources.filter(
      /** Keep entries that satisfy the condition while resolve character item sources. */ (
        descriptor
      ) => descriptor.dataset !== "classFeatures"
    ),
  ];
  await preloadNetherscrollsCharacterDocuments(
    sources.map(({ dataset, netherscrollsId }) => ({ dataset, id: netherscrollsId }))
  );
  for (const [index, descriptor] of orderedSources.entries()) {
    onProgress?.(index + 1, sources.length);
    try {
      const resolved = await resolveNetherscrollsCharacterItemSource(
        descriptor.source,
        descriptor.dataset,
        {
          netherscrollsId: descriptor.netherscrollsId,
          required: descriptor.embed !== false,
        }
      );
      if (resolved?.item && descriptor.embed !== false) items.push(resolved.item);
    } catch (error) {
      reportNetherscrollsTransferItemError(
        descriptor.source?.name ?? descriptor.netherscrollsId ?? "Item",
        error
      );
      if (descriptor.embed !== false) failures.push(error);
    }
  }
  if (failures.length)
    throw new AggregateError(
      failures,
      `Netherscrolls import is incomplete: ${failures.length} required document(s) could not be resolved. The sync remains queued.`
    );
  return { items, fetched };
}

/** Resolve character item source. */
async function resolveNetherscrollsCharacterItemSource(
  source,
  fallbackDataset = null,
  { netherscrollsId: suppliedNetherscrollsId = null, required = true } = {}
) {
  const dataset = getNetherscrollsCharacterItemDataset(source, fallbackDataset);
  const netherscrollsId =
    normalizeNetherscrollsReferenceValue(suppliedNetherscrollsId) ??
    getNetherscrollsCharacterSourceId(source);
  const direct = getNetherscrollsFoundryItemPayload(source) ?? source;
  if (source?.kind === "personal") {
    return {
      item: {
        name: source.name,
        type: "loot",
        img: NETHERSCROLLS_DEFAULT_IMAGE,
        system: {
          description: { value: escapeHtml(source.description ?? "") },
          quantity: source.quantity ?? 1,
          weight: duplicateNetherscrollsData(source.weight ?? { value: 0, units: "lb" }),
          ...(source.goldValue == null
            ? {}
            : { price: { value: source.goldValue, denomination: "gp" } }),
        },
        flags: { netherscrolls: { kind: "personal", inventoryId: source.id } },
      },
    };
  }
  const document = netherscrollsId
    ? await findNetherscrollsCompendiumDocumentById(dataset, netherscrollsId)
    : null;
  debugNetherscrollsCharacterImport(
    document
      ? "Matched character content to an imported compendium document."
      : "No imported compendium document matched character content after targeted fetch.",
    {
      dataset,
      netherscrollsId,
      documentId: document?.id ?? null,
      documentName: document?.name ?? null,
    }
  );
  const hasCompleteFoundryItem =
    direct &&
    typeof direct === "object" &&
    toTrimmedStringOrNull(direct.type) &&
    direct.system &&
    typeof direct.system === "object";
  if (!document && !hasCompleteFoundryItem) {
    if (source.spellContext && source.spellContext.casting?.available !== true) {
      return {
        item: prepareNetherscrollsCharacterActorItemData(
          null,
          {
            name:
              source.spellContext.casting?.spellName ?? `Unavailable spell (${netherscrollsId})`,
            type: "spell",
            system: { level: source.spellContext.casting?.spellLevel ?? 0, activities: {} },
          },
          source,
          netherscrollsId,
          "spells"
        ),
      };
    }
    const message = `Could not resolve required Netherscrolls ${dataset} ${netherscrollsId ?? "reference"} through Foundry Import selection.`;
    if (required) throw new Error(message);
    console.warn(`${MODULE_ID} | ${message}`);
    return { item: null };
  }
  const item = prepareNetherscrollsCharacterActorItemData(
    document,
    direct,
    source,
    netherscrollsId,
    dataset
  );
  return { item };
}

/** Coalesce duplicate selection refreshes within the same guild scope to avoid redundant library requests. */
async function fetchNetherscrollsCharacterSelection(selection, { guildId = undefined } = {}) {
  const entries = Object.entries(selection).flatMap(
    /** Perform the callback while fetch character selection. */ ([dataset, ids]) =>
      [...new Set(ids)].map(
        /** Transform each entry while fetch character selection. */ (id) => ({ dataset, id })
      )
  );
  const result = { data: {} };
  const read = /** Read. */ async (entries) => {
    const body = {};
    for (const { dataset, id } of entries) (body[dataset] ??= []).push(id);
    try {
      const response = await requestNetherscrollsJson(NETHERSCROLLS_IMPORT_SELECTION_ENDPOINT, {
        method: "POST",
        apiKey: getNetherscrollsApiKey(),
        guildId,
        body,
        operation: "Character material lookup",
      });
      for (const dataset of Object.keys(body))
        (result.data[dataset] ??= []).push(
          ...(getNetherscrollsResponseDataset(response, dataset) ?? [])
        );
    } catch (error) {
      if ([401, 403].includes(error?.status)) throw error;
      if (error?.status === 400 && entries.length > 1) {
        for (const entry of entries) await read([entry]);
      } else
        reportNetherscrollsTransferItemError(
          entries
            .map(/** Transform each entry while fetch character selection. */ (entry) => entry.id)
            .join(", "),
          error
        );
    }
  };
  for (let offset = 0; offset < entries.length; offset += 100)
    await read(entries.slice(offset, offset + 100));
  return result;
}

/** Import missing character documents. */
async function importMissingNetherscrollsCharacterDocuments(
  sources,
  { guildId = undefined, force = false } = {}
) {
  const guildScope = getNetherscrollsRequestGuildId(guildId);
  const supportedDatasets = new Set([
    "items",
    "feats",
    "spells",
    "classes",
    "subclasses",
    "backgrounds",
    "races",
  ]);
  const refresh = [];
  for (const descriptor of sources) {
    const dataset = descriptor?.dataset;
    const id = normalizeNetherscrollsReferenceValue(descriptor?.netherscrollsId);
    if (!id || !supportedDatasets.has(dataset)) continue;
    // Refresh linked records from the API unless this client just refreshed the
    // same healthy canonical document. This preserves authoritative content
    // while avoiding identical selection requests across adjacent characters.
    refresh.push({ dataset, id });
  }
  if (!refresh.length) return 0;

  const candidates = Array.from(
    new Map(
      refresh.map(
        /** Transform each entry while import missing character documents. */ (entry) => [
          `${entry.dataset}:${entry.id}`,
          entry,
        ]
      )
    ).values()
  );
  const now = Date.now();
  for (const [cacheKey, refreshedAt] of netherscrollsCharacterSelectionRefreshes) {
    if (now - refreshedAt >= NETHERSCROLLS_CHARACTER_SELECTION_CACHE_TTL_MS) {
      netherscrollsCharacterSelectionRefreshes.delete(cacheKey);
    }
  }
  const unique = [];
  const isRecent = ({ dataset, id }) =>
    !force && netherscrollsCharacterSelectionRefreshes.has(`${guildScope}:${dataset}:${id}`);
  await preloadNetherscrollsCharacterDocuments(candidates.filter(isRecent));
  for (const entry of candidates) {
    const cacheKey = `${guildScope}:${entry.dataset}:${entry.id}`;
    const refreshedAt = netherscrollsCharacterSelectionRefreshes.get(cacheKey) ?? 0;
    if (force || now - refreshedAt >= NETHERSCROLLS_CHARACTER_SELECTION_CACHE_TTL_MS) {
      unique.push(entry);
      continue;
    }
    const document = await findNetherscrollsCompendiumDocumentById(entry.dataset, entry.id);
    if (!document || isStaleNetherscrollsCharacterLibraryDocument(document, entry.dataset)) {
      netherscrollsCharacterSelectionRefreshes.delete(cacheKey);
      unique.push(entry);
    }
  }
  if (!unique.length) return 0;
  // A changed class also rewrites its subclasses, so it goes first and they are checked after it.
  unique.sort((a, b) => Number(b.dataset === "classes") - Number(a.dataset === "classes"));

  let importedCount = 0;
  let written = 0;
  for (let offset = 0; offset < unique.length; offset += 100) {
    const chunk = unique.slice(offset, offset + 100);
    const selection = {};
    for (const { dataset, id } of chunk) {
      selection[dataset] ??= [];
      selection[dataset].push(id);
    }
    const response = await fetchNetherscrollsCharacterSelection(selection, { guildId: guildScope });
    for (const dataset of Object.keys(selection)) {
      const rows = getNetherscrollsResponseDataset(response, dataset) ?? [];
      written += await importNetherscrollsChangedRows(dataset, rows, { force });
    }
    await preloadNetherscrollsCharacterDocuments(chunk);
    for (const entry of chunk) {
      const document = await findNetherscrollsCompendiumDocumentById(entry.dataset, entry.id);
      const cacheKey = `${guildScope}:${entry.dataset}:${entry.id}`;
      if (document && !isStaleNetherscrollsCharacterLibraryDocument(document, entry.dataset)) {
        netherscrollsCharacterSelectionRefreshes.set(cacheKey, Date.now());
      } else {
        netherscrollsCharacterSelectionRefreshes.delete(cacheKey);
      }
    }
    importedCount += Object.values(response?.data ?? {})
      .filter(Array.isArray)
      .reduce(
        /** Combine entries into a result while import missing character documents. */ (
          count,
          rows
        ) => count + rows.length,
        0
      );
  }
  console.info(
    `${MODULE_ID} | Foundry Import | Library content: ${written} changed, ${importedCount - written} already up to date.`
  );
  return importedCount;
}

// Raise it when a converter fix must reach unchanged rows before the next module version.
const NETHERSCROLLS_CONVERTER_REVISION = 4;

/**
 * Identify what a library document was converted from. The module, system, and Foundry versions are
 * part of it, so a converter fix in a new release also reaches rows that did not change.
 */
function buildNetherscrollsImportStamp(row) {
  const content = JSON.stringify(row);
  return [
    game.modules?.get?.(MODULE_ID)?.version,
    NETHERSCROLLS_CONVERTER_REVISION,
    game.system?.version,
    game.release?.generation,
    content.length,
    buildNetherscrollsStableId(content),
  ].join("|");
}

/** A class is complete only while its features and subclasses are still in their compendiums. */
async function hasNetherscrollsCompleteClass(row) {
  for (const [typeKey, ids] of [
    [
      "classFeatures",
      getNetherscrollsClassFeatureItemDescriptors([row])
        .filter((descriptor) => !descriptor.deleted)
        .map((descriptor) => descriptor.netherscrollsId),
    ],
    [
      "subclasses",
      getNetherscrollsSubclasses(row)
        .filter((subclass) => !isNetherscrollsDeleted(subclass))
        .map(getNetherscrollsSourceId),
    ],
  ]) {
    const index = await getCompendiumDocumentsByNetherId(await getNetherscrollsImportPack(typeKey));
    if (ids.some((id) => id && !index.has(String(id)))) return false;
  }
  return true;
}

/** Write only the rows whose library document is missing, outdated, or incomplete. */
async function importNetherscrollsChangedRows(dataset, rows, { force = false } = {}) {
  await preloadNetherscrollsCharacterDocuments(
    rows.map((row) => ({ dataset, id: getNetherscrollsSourceId(row) }))
  );
  const changed = [];
  const stamps = new Map();
  for (const row of rows) {
    const id = normalizeNetherscrollsReferenceValue(getNetherscrollsSourceId(row));
    const stamp = buildNetherscrollsImportStamp(row);
    if (!force && id && !isNetherscrollsDeleted(row)) {
      const document = await findNetherscrollsCompendiumDocumentById(dataset, id);
      if (
        document?.flags?.[MODULE_ID]?.importStamp === stamp &&
        !isNetherscrollsUnresolvedImageKey(document.img) &&
        (dataset !== "classes" || (await hasNetherscrollsCompleteClass(row)))
      )
        continue;
    }
    changed.push(row);
    if (id && !isNetherscrollsDeleted(row)) stamps.set(id, stamp);
  }
  if (!changed.length) return 0;

  // A row whose image is unavailable now is checked again next time.
  await sanitizeNetherscrollsImportResponseImages(changed);
  for (const row of changed) {
    const id = normalizeNetherscrollsReferenceValue(getNetherscrollsSourceId(row));
    if (stamps.has(id) && buildNetherscrollsImportStamp(row) !== stamps.get(id)) stamps.delete(id);
  }

  const apply = async (group) => {
    const ids = group.map((row) =>
      normalizeNetherscrollsReferenceValue(getNetherscrollsSourceId(row))
    );
    try {
      await applyNetherscrollsImportResponse({ data: { [dataset]: group } }, null, [dataset]);
    } catch (error) {
      if (error?.netherscrollsWriteFailure) {
        reportNetherscrollsTransferItemError(group.length === 1 ? group[0].name : dataset, error);
        throw error;
      }
      // Apply records independently; a bad record must not remove a working cached definition.
      if (group.length > 1) {
        for (const row of group) await apply([row]);
        return;
      }
      for (const id of ids) stamps.delete(id);
      reportNetherscrollsTransferItemError(group[0].name ?? ids[0] ?? dataset, error);
    }
  };
  await apply(changed);
  await saveNetherscrollsImportStamps(dataset, stamps);
  return changed.length;
}

/** Record the stamps last, so an interrupted import is never taken for a complete one. */
async function saveNetherscrollsImportStamps(dataset, stamps) {
  const pack = await getNetherscrollsImportPack(dataset);
  const ItemClass = globalThis.Item?.implementation ?? globalThis.Item;
  if (!pack || !stamps.size || typeof ItemClass?.updateDocuments !== "function") return;
  try {
    const documents = await findNetherscrollsCompendiumDocuments(pack, stamps.keys());
    const updates = [...stamps]
      // Every library write clears the stamp. One still there means Foundry rejected that write.
      .filter(([id]) => documents.get(id)?.flags?.[MODULE_ID]?.importStamp === "")
      .map(([id, importStamp]) => ({
        _id: documents.get(id).id,
        flags: { [MODULE_ID]: { importStamp } },
      }));
    if (updates.length)
      await ItemClass.updateDocuments(updates, {
        pack: pack.collection,
        render: false,
        netherscrollsTransfer: true,
      });
  } catch (error) {
    // The content is saved; without its stamp it is only written again next time.
    console.warn(`${MODULE_ID} | Unable to mark imported ${dataset} as up to date.`, error);
  }
  invalidateNetherscrollsCompendiumDocumentIdCache(dataset);
}

/** Load the library documents of several references with one request per compendium. */
async function preloadNetherscrollsCharacterDocuments(entries) {
  const idsByDataset = new Map();
  for (const { dataset, id } of entries) {
    const netherscrollsId = normalizeNetherscrollsReferenceValue(id);
    if (!dataset || !netherscrollsId) continue;
    if (!idsByDataset.has(dataset)) idsByDataset.set(dataset, new Set());
    idsByDataset.get(dataset).add(netherscrollsId);
  }
  for (const [dataset, ids] of idsByDataset)
    await findNetherscrollsCompendiumDocuments(await getNetherscrollsImportPack(dataset), ids);
}

/** Determine whether stale character library document. */
function isStaleNetherscrollsCharacterLibraryDocument(document, dataset) {
  const expectedType = {
    backgrounds: "background",
    races: "race",
    classes: "class",
    subclasses: "subclass",
    spells: "spell",
    feats: "feat",
  }[dataset];
  if (expectedType && toTrimmedStringOrNull(document?.type) !== expectedType) return true;
  const img = toTrimmedStringOrNull(document?.img);
  return isNetherscrollsUnresolvedImageKey(img) || img === NETHERSCROLLS_IMPORT_IMAGE;
}

/** Find compendium document by id. */
async function findNetherscrollsCompendiumDocumentById(dataset, netherscrollsId) {
  const pack = await getNetherscrollsImportPack(dataset);
  if (!pack) {
    debugNetherscrollsCharacterImport(
      "No compendium pack is available for character content lookup.",
      {
        dataset,
        netherscrollsId,
      }
    );
    return null;
  }
  const documentsById = await findNetherscrollsCompendiumDocuments(pack, [netherscrollsId]);
  const document = documentsById.get(String(netherscrollsId)) ?? null;
  debugNetherscrollsCharacterImport(
    "Looked up imported compendium content by Netherscrolls flag.",
    {
      dataset,
      netherscrollsId,
      pack: pack.collection,
      matched: Boolean(document),
    }
  );
  return document;
}

export { resolveNetherscrollsCharacterItemSources };
