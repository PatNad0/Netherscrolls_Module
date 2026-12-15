/**
 * Companion rows of the transfer window's character list. Each companion is its own entry under
 * its character: ticking the character ticks its companions, and each can still be picked alone.
 */
import { toTrimmedStringOrNull } from "../core/utils.js";
import { getNetherscrollsCompanionEntryId } from "../data/companions.js";
import { normalizeNetherscrollsReferenceValue } from "../data/references.js";
import { findNetherscrollsCompanionActor } from "../foundry/actors.js";

/** The companions listed for a character; `error` marks one the API could not prepare. */
function getNetherscrollsListedCompanions(importedCharacter) {
  const ready = (importedCharacter?.companions ?? []).map(
    /** Describe a transferable companion. */ (entry) => ({
      id: getNetherscrollsCompanionEntryId(entry),
      name:
        toTrimmedStringOrNull(entry?.companion?.name ?? entry?.foundryActor?.name) ?? "Companion",
      error: null,
    })
  );
  const failed = (importedCharacter?.companionFailures ?? []).map(
    /** Describe a companion the API could not prepare. */ (failure) => ({
      id: normalizeNetherscrollsReferenceValue(failure?.companionId),
      name: toTrimmedStringOrNull(failure?.name) ?? "Companion",
      error: toTrimmedStringOrNull(failure?.message) ?? "Netherscrolls could not prepare it.",
    })
  );
  return [...ready, ...failed].filter(/** Keep identified ones. */ (companion) => companion.id);
}

/** One companion row with its own checkbox and status. */
function buildNetherscrollsCompanionRow(importedCharacter, companion, guildId) {
  const row = document.createElement("tr");
  row.className = "ns-companion-row";
  const selectCell = document.createElement("td");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.name = "companionIds";
  checkbox.value = companion.id;
  checkbox.id = `ns-companion-${companion.id}`;
  checkbox.dataset.nsCharacterId = importedCharacter.id;
  checkbox.disabled = Boolean(companion.error);
  selectCell.appendChild(checkbox);

  const nameCell = document.createElement("td");
  const label = document.createElement("label");
  label.htmlFor = checkbox.id;
  label.textContent = companion.name;
  const detail = document.createElement("small");
  detail.textContent = "Companion";
  nameCell.append(label, detail);

  const statusCell = document.createElement("td");
  const existing = findNetherscrollsCompanionActor(companion.id, { guildId });
  statusCell.className = `ns-character-status ${existing ? "is-existing" : "is-new"}`;
  statusCell.textContent = companion.error ? "Unavailable" : existing ? "Yes" : "Not yet";
  statusCell.title =
    companion.error ??
    (existing
      ? `Importing updates the Foundry actor "${existing.name}". Sending writes it back to Netherscrolls.`
      : `Importing creates a new Foundry actor. ${importedCharacter.name} must be in Foundry.`);
  row.append(selectCell, nameCell, statusCell);
  return row;
}

/** The companion rows under a character; none when it has no companion. */
function buildNetherscrollsCompanionRows(importedCharacter, { guildId = undefined } = {}) {
  return getNetherscrollsListedCompanions(importedCharacter).map(
    /** Build one row. */ (companion) =>
      buildNetherscrollsCompanionRow(importedCharacter, companion, guildId)
  );
}

/** Tick or untick a character's companions with it; each stays separately changeable. */
function syncNetherscrollsCompanionCheckboxes(panel, characterInput) {
  for (const input of panel.querySelectorAll('[name="companionIds"]:not(:disabled)'))
    if (input.dataset.nsCharacterId === characterInput.value)
      input.checked = characterInput.checked;
}

/** List every checkbox that can be ticked, companions included. */
function getNetherscrollsCharacterCheckboxes(panel) {
  return Array.from(
    panel.querySelectorAll(
      '[name="characterIds"]:not(:disabled), [name="companionIds"]:not(:disabled)'
    )
  );
}

/** Make the header checkbox show whether all, some, or none of the list is ticked. */
function refreshNetherscrollsSelectAll(panel) {
  const selectAll = panel.querySelector("[data-ns-select-all]");
  if (!selectAll) return;
  const inputs = getNetherscrollsCharacterCheckboxes(panel);
  const ticked = inputs.filter(/** Keep the ticked ones. */ (input) => input.checked).length;
  selectAll.checked = ticked > 0 && ticked === inputs.length;
  selectAll.indeterminate = ticked > 0 && ticked < inputs.length;
}

/**
 * The ticked entries, in list order: `{ character, includeCharacter, companionIds, name }`.
 * `companionIds` is null when every companion travels with its character.
 */
function getNetherscrollsCharacterSelection(panel, characters) {
  const picked = new Set(
    Array.from(panel.querySelectorAll('[name="characterIds"]:checked')).map(
      /** Read the character id. */ (input) => input.value
    )
  );
  const pickedCompanions = new Set(
    Array.from(panel.querySelectorAll('[name="companionIds"]:checked')).map(
      /** Read the companion id. */ (input) => input.value
    )
  );
  const entries = [];
  for (const character of characters) {
    const available = getNetherscrollsListedCompanions(character).filter(
      /** Keep the ones that can be picked. */ (companion) => !companion.error
    );
    const companions = available.filter(
      /** Keep the ticked ones. */ (companion) => pickedCompanions.has(companion.id)
    );
    const includeCharacter = picked.has(character.id);
    if (!includeCharacter && !companions.length) continue;
    const names = companions.map(/** Read the name. */ (companion) => companion.name);
    entries.push({
      character,
      includeCharacter,
      companionIds:
        includeCharacter && companions.length === available.length
          ? null
          : new Set(companions.map(/** Read the id. */ (companion) => companion.id)),
      name: includeCharacter ? character.name : `${names.join(", ")} (${character.name})`,
    });
  }
  return entries;
}

/** Tick the given entries again, so a failed import or export can be retried. */
function restoreNetherscrollsCharacterSelection(list, entries) {
  for (const entry of entries) {
    for (const input of list.querySelectorAll('[name="characterIds"]'))
      if (entry.includeCharacter && input.value === entry.character.id) input.checked = true;
    for (const input of list.querySelectorAll('[name="companionIds"]:not(:disabled)'))
      if (
        input.dataset.nsCharacterId === entry.character.id &&
        (!entry.companionIds || entry.companionIds.has(input.value))
      )
        input.checked = true;
  }
  refreshNetherscrollsSelectAll(list);
}

export {
  buildNetherscrollsCompanionRows,
  getNetherscrollsCharacterCheckboxes,
  getNetherscrollsCharacterSelection,
  refreshNetherscrollsSelectAll,
  restoreNetherscrollsCharacterSelection,
  syncNetherscrollsCompanionCheckboxes,
};
