/**
 * Show Netherscrolls references in Foundry text: "@NS[items.<id>]{Name}" as a link to the library
 * document, "@NSEmbed[monsters.<id>]{Name}" as its stat block. The stored text keeps the reference,
 * so it still matches Netherscrolls. Displaying text never downloads anything.
 */
import { MODULE_ID } from "../core/constants.js";
import { getNetherscrollsApiKey } from "../core/settings.js";
import { escapeHtml } from "../core/utils.js";
import {
  canNetherscrollsTextShowStatBlocks,
  findNetherscrollsReferenceEntry,
  importNetherscrollsMissingMonsters,
} from "../import/monster-references.js";

/** Register both references. Only an embed may replace the paragraph that holds it. */
function registerNetherscrollsTextEnrichers() {
  const enrichers = globalThis.CONFIG?.TextEditor?.enrichers;
  if (!Array.isArray(enrichers)) return;
  enrichers.push(
    {
      id: "netherscrolls-embed",
      pattern: /@NSEmbed\[([a-z-]+)\.([^\]\s]+)\](?:\{([^}]*)\})?/gi,
      replaceParent: true,
      enricher: enrichNetherscrollsEmbed,
      onRender: activateNetherscrollsMonsterFetch,
    },
    {
      id: "netherscrolls-link",
      pattern: /@NS\[([a-z-]+)\.([^\]\s]+)\](?:\{([^}]*)\})?/gi,
      enricher: ([, dataset, id, label], options) =>
        buildNetherscrollsReferenceLink(dataset.toLowerCase(), id, label, options),
    }
  );
}

/** Let Foundry render one of its own references, keeping its permissions and nesting limits. */
async function renderNetherscrollsFoundryReference(reference, options) {
  const TextEditorClass =
    globalThis.foundry?.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  const container = document.createElement("div");
  container.innerHTML = await TextEditorClass.enrichHTML(reference, options);
  return container;
}

/** Link to the library document, or show its plain name when it is not available. */
async function buildNetherscrollsReferenceLink(dataset, id, label, options = {}) {
  const entry = await findNetherscrollsReferenceEntry(dataset, id);
  const name = label || entry?.name || "Netherscrolls reference";
  if (entry) {
    const link = await renderNetherscrollsFoundryReference(
      `@UUID[${entry.uuid}]{${escapeHtml(name)}}`,
      options
    );
    if (link.firstElementChild) return link.firstElementChild;
  }
  const text = document.createElement("span");
  text.textContent = name;
  return text;
}

/** Show a monster's stat block; a long list of monsters shows links instead. */
async function enrichNetherscrollsEmbed([, rawDataset, id, label], options = {}) {
  const dataset = rawDataset.toLowerCase();
  const item = options.relativeTo;
  if (!canNetherscrollsTextShowStatBlocks(item?.system?.description?.value))
    return buildNetherscrollsReferenceLink(dataset, id, label, options);

  const entry = await findNetherscrollsReferenceEntry(dataset, id);
  if (entry) {
    const kind = dataset === "monsters" ? " statblock" : "";
    const embed = await renderNetherscrollsFoundryReference(
      `@Embed[${entry.uuid}${kind} caption=false]{${escapeHtml(label || entry.name)}}`,
      options
    );
    embed.classList.add("netherscrolls-embed");
    return embed;
  }

  const placeholder = await buildNetherscrollsReferenceLink(dataset, id, label, options);
  if (dataset !== "monsters" || !game.user?.isGM || !getNetherscrollsApiKey()) return placeholder;
  const fetchLink = document.createElement("a");
  fetchLink.classList.add("netherscrolls-fetch-monster");
  fetchLink.dataset.monsterId = id;
  fetchLink.dataset.label = label ?? "";
  const guildId = item?.actor?.flags?.netherscrolls?.guildId;
  if (guildId) fetchLink.dataset.guildId = guildId;
  fetchLink.title = "Fetch this monster from Netherscrolls to show its stat block";
  fetchLink.innerHTML = '<i class="fas fa-cloud-download-alt"></i> Fetch';
  const missing = document.createElement("span");
  missing.append(placeholder, " ", fetchLink);
  return missing;
}

/** Make the Fetch link work wherever the text is displayed, including detached windows. */
function activateNetherscrollsMonsterFetch(element) {
  const link = element.querySelector?.(".netherscrolls-fetch-monster");
  if (!link || link.dataset.active) return;
  link.dataset.active = "true";
  link.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (link.dataset.busy || !game.user?.isGM) return;
    link.dataset.busy = "true";
    const { monsterId, label, guildId } = link.dataset;
    const name = label || "The monster";
    try {
      await importNetherscrollsMissingMonsters([monsterId], { guildId });
      if (!(await findNetherscrollsReferenceEntry("monsters", monsterId)))
        throw new Error("Netherscrolls did not return it");
      element.replaceChildren(await enrichNetherscrollsEmbed([null, "monsters", monsterId, label]));
    } catch (error) {
      console.error(`${MODULE_ID} | Monster ${monsterId} could not be fetched.`, error);
      ui?.notifications?.error?.(`${name} could not be fetched: ${error?.message ?? error}`);
    } finally {
      delete link.dataset.busy;
    }
  });
}

export { registerNetherscrollsTextEnrichers };
