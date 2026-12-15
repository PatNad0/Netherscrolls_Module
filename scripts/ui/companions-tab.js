/**
 * Add a Companions tab to the D&D5e character sheet. It lists the character's companion Actors,
 * which stay Actors of their own: the tab only shows them, opens their sheets and lets them be
 * dragged to the scene. A character without a companion has no tab.
 */
import { MODULE_ID } from "../core/constants.js";
import { getActorNetherscrollsGuildId } from "../api/client.js";
import {
  getActorCharacterId,
  getActorCompanionId,
  getActorCompanionOwnerId,
} from "../data/references.js";
import { getNetherscrollsCharacterCompanionActors } from "../foundry/actors.js";
import { getWorldActors } from "../foundry/collections.js";

// D&D5e clears the active tab's class with /tab-\w+/: the id must not contain a hyphen.
const NETHERSCROLLS_COMPANIONS_TAB = "nsCompanions";

// Set while a companion is dragged from the tab, so dropping it back does nothing.
let netherscrollsCompanionDragging = false;

/** The companions of a character the current user may see. */
function getNetherscrollsVisibleCompanions(actor) {
  const characterId = actor?.type === "character" ? getActorCharacterId(actor) : null;
  if (!characterId) return [];
  return getNetherscrollsCharacterCompanionActors(characterId, {
    guildId: getActorNetherscrollsGuildId(actor) || undefined,
  })
    .filter(
      /** Keep visible Actors. */ (companion) =>
        companion.testUserPermission?.(game.user, "LIMITED") ?? true
    )
    .sort(/** Order by name. */ (a, b) => String(a.name).localeCompare(String(b.name)));
}

/** What the tab shows of one companion; its numbers need at least observer access. */
function buildNetherscrollsCompanionCard(companion) {
  const { hp, ac } = companion.system?.attributes ?? {};
  const observed = companion.testUserPermission?.(game.user, "OBSERVER") ?? true;
  const max = hp?.effectiveMax ?? hp?.max;
  return {
    id: companion.id,
    uuid: companion.uuid,
    name: companion.name,
    img: companion.img,
    hp: observed && hp ? `${hp.value ?? 0} / ${max ?? 0}` : null,
    tempHp: observed && Number(hp?.temp) > 0 ? hp.temp : null,
    ac: observed ? (ac?.value ?? null) : null,
  };
}

/** The class of a sheet's chain that declares a static property itself. */
function getNetherscrollsStaticOwner(SheetClass, property) {
  for (let cls = SheetClass; typeof cls === "function"; cls = Object.getPrototypeOf(cls))
    if (Object.hasOwn(cls, property)) return cls;
  return null;
}

/** Add the tab to every registered D&D5e character sheet, once. */
function installNetherscrollsCompanionsTab() {
  // The module listens to no D&D5e event, so the template asks for the cards itself.
  globalThis.Handlebars?.registerHelper("netherscrollsCompanions", getNetherscrollsCompanionCards);
  const registrations = globalThis.CONFIG?.Actor?.sheetClasses?.character ?? {};
  for (const { cls } of Object.values(registrations)) {
    const tabsOwner = getNetherscrollsStaticOwner(cls, "TABS");
    const partsOwner = getNetherscrollsStaticOwner(cls, "PARTS");
    // Only sheets built like D&D5e's own: others have no place for the tab.
    if (!Array.isArray(tabsOwner?.TABS) || !partsOwner?.PARTS?.features) continue;
    if (
      !tabsOwner.TABS.some(/** Find our tab. */ ({ tab }) => tab === NETHERSCROLLS_COMPANIONS_TAB)
    ) {
      const features = tabsOwner.TABS.findIndex(
        /** Find the features tab. */ ({ tab }) => tab === "features"
      );
      if (features < 0) continue;
      const tabs = [...tabsOwner.TABS];
      tabs.splice(features + 1, 0, {
        tab: NETHERSCROLLS_COMPANIONS_TAB,
        label: "Companions",
        icon: "fas fa-paw",
        condition: /** Show the tab only when there is a companion. */ (actor) =>
          getNetherscrollsVisibleCompanions(actor).length > 0,
      });
      tabsOwner.TABS = tabs;
    }
    if (partsOwner.PARTS[NETHERSCROLLS_COMPANIONS_TAB]) continue;
    const parts = {};
    for (const [id, part] of Object.entries(partsOwner.PARTS)) {
      parts[id] = part;
      if (id === "features")
        parts[NETHERSCROLLS_COMPANIONS_TAB] = {
          container: { classes: ["tab-body"], id: "tabs" },
          template: `modules/${MODULE_ID}/templates/companions-tab.hbs`,
          scrollable: [""],
        };
    }
    partsOwner.PARTS = parts;
  }
}

/** The tab's cards, read by its template through the `netherscrollsCompanions` helper. */
function getNetherscrollsCompanionCards(actor) {
  return getNetherscrollsVisibleCompanions(actor).map(buildNetherscrollsCompanionCard);
}

/** Let a companion be dragged from the tab, like from the Actors sidebar. */
function activateNetherscrollsCompanionsTab(element) {
  const section = element?.querySelector?.(
    `section.tab[data-tab="${NETHERSCROLLS_COMPANIONS_TAB}"]`
  );
  if (!section || section.dataset.nsBound) return;
  section.dataset.nsBound = "1";
  section.addEventListener(
    "dragstart",
    /** Carry the Actor. */ (event) => {
      const id = event.target?.closest?.("[data-ns-companion]")?.dataset.nsCompanion;
      const companion = getWorldActors().find(/** Match the id. */ (actor) => actor.id === id);
      if (!companion) return;
      event.stopPropagation();
      netherscrollsCompanionDragging = true;
      event.dataTransfer.setData("text/plain", JSON.stringify(companion.toDragData()));
    }
  );
  section.addEventListener(
    "dragend",
    /** The drag is over. */ () => {
      netherscrollsCompanionDragging = false;
    }
  );
  // D&D5e offers to transform a character into an Actor dropped on its sheet.
  section.addEventListener(
    "drop",
    /** Ignore a companion dropped back on its own list. */ (event) => {
      if (!netherscrollsCompanionDragging) return;
      event.preventDefault();
      event.stopPropagation();
    }
  );
}

/** Refresh the open sheets of a companion's character when the companion changes. */
function refreshNetherscrollsCompanionsTab(companion, options = {}) {
  // Imports write quietly and refresh the sheet once, at their end.
  if (options?.render === false || !getActorCompanionId(companion)) return;
  const ownerId = getActorCompanionOwnerId(companion);
  if (!ownerId) return;
  for (const actor of getWorldActors()) {
    if (getActorCharacterId(actor) !== ownerId) continue;
    const sheet = actor.sheet;
    if (!sheet?.rendered || typeof sheet.render !== "function") continue;
    const shown = sheet.element?.querySelector?.(
      `nav [data-tab="${NETHERSCROLLS_COMPANIONS_TAB}"]`
    );
    const remains = getNetherscrollsVisibleCompanions(actor).length > 0;
    // Redraw only the tab, so nothing being typed elsewhere on the sheet is disturbed.
    sheet.render(shown && remains ? { parts: [NETHERSCROLLS_COMPANIONS_TAB] } : false);
  }
}

export {
  activateNetherscrollsCompanionsTab,
  installNetherscrollsCompanionsTab,
  refreshNetherscrollsCompanionsTab,
};
