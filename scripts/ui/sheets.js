/**
 * Integrate transfer controls and spellbook ordering with supported actor sheets.
 * Repeated render hooks must reuse controls and avoid wrapping a sheet prototype twice.
 */
import { MODULE_ID } from "../core/constants.js";
import { isFoundryExportButtonEnabled } from "../core/settings.js";
import { toNumber } from "../core/utils.js";
import { getActorCharacterId } from "../data/references.js";
import { exportActorToNetherscrolls, importActorFromNetherscrolls } from "../export/transfer.js";

const netherscrollsSpellbookPatchedClasses = new WeakSet();

/** Wrap each supported sheet prototype once so repeated renders cannot stack sorting wrappers. */
function installNetherscrollsSpellbookSectionOrdering() {
  const characterSheets = globalThis.CONFIG?.Actor?.sheetClasses?.character ?? {};
  for (const registration of Object.values(characterSheets)) {
    const SheetClass = registration?.cls;
    const prototype = SheetClass?.prototype;
    if (
      typeof SheetClass !== "function" ||
      typeof prototype?._prepareSpellbook !== "function" ||
      netherscrollsSpellbookPatchedClasses.has(SheetClass)
    ) {
      continue;
    }

    const prepareSpellbook = prototype._prepareSpellbook;
    Object.defineProperty(prototype, "_prepareSpellbook", {
      configurable: true,
      writable: true,
      value: /** Handle value. */ function prepareOrderedNetherscrollsSpellbook(...args) {
        return sortNetherscrollsSpellbookSections(prepareSpellbook.apply(this, args));
      },
    });
    netherscrollsSpellbookPatchedClasses.add(SheetClass);
  }
}

/** Sort spellbook sections. */
function sortNetherscrollsSpellbookSections(spellbook) {
  if (!spellbook || typeof spellbook !== "object" || Array.isArray(spellbook)) return spellbook;
  return Object.fromEntries(
    Object.entries(spellbook).sort(
      /** Order the entries while sort spellbook sections. */ (
        [leftKey, left],
        [rightKey, right]
      ) => {
        const orderDifference = toNumber(left?.order, 1000) - toNumber(right?.order, 1000);
        if (orderDifference) return orderDifference;

        const levelDifference =
          getNetherscrollsSpellbookSectionLevel(leftKey, left) -
          getNetherscrollsSpellbookSectionLevel(rightKey, right);
        if (levelDifference) return levelDifference;

        return String(left?.label ?? leftKey).localeCompare(
          String(right?.label ?? rightKey),
          game?.i18n?.lang
        );
      }
    )
  );
}

/** Retrieve spellbook section level. */
function getNetherscrollsSpellbookSectionLevel(key, section) {
  const datasetLevel = Number(section?.dataset?.level);
  if (Number.isFinite(datasetLevel)) return datasetLevel;
  const keyLevel = /^spell(\d+)$/i.exec(String(key ?? ""));
  return keyLevel ? Number(keyLevel[1]) : Number.POSITIVE_INFINITY;
}

/** Handle rerender actor sheets. */
function rerenderActorSheets() {
  const apps = Object.values(ui?.windows ?? {});
  for (const app of apps) {
    if (app?.actor || app?.document?.documentName === "Actor") {
      app.render(false);
    }
  }
}

/** Determine whether actor sheet app. */
function isActorSheetApp(app) {
  const actor = getActorFromApp(app);
  if (!hasNetherscrollsTransferButtons(actor)) return false;
  const registrations = globalThis.CONFIG?.Actor?.sheetClasses?.character ?? {};
  return Object.values(registrations).some(
    ({ cls }) => typeof cls === "function" && app instanceof cls
  );
}

/** Retrieve actor from app. */
function getActorFromApp(app) {
  if (app?.actor) return app.actor;
  if (app?.document?.documentName === "Actor") return app.document;
  if (app?.object?.documentName === "Actor") return app.object;
  if (app?.object?.actor) return app.object.actor;
  return null;
}

/** Character sheets get the transfer buttons. */
function hasNetherscrollsTransferButtons(actor) {
  return actor?.type === "character";
}

/** Handle inject foundry export button v1. */
function injectFoundryExportButtonV1(app, html) {
  if (!isFoundryExportButtonEnabled()) return;
  if (!isActorSheetApp(app)) return;
  if (!html?.closest) return;

  const appElement = html.closest(".app");
  if (!appElement?.find) return;

  const actor = getActorFromApp(app);

  const header = appElement.find(".window-header");
  if (!header.length) return;
  if (header.find(".netherscrolls-export-button, .netherscrolls-import-button").length) return;

  const exportButton = $(
    `<a class="header-button netherscrolls-export-button" title="Foundry Export">
      <i class="fas fa-cloud-upload-alt"></i>Foundry Export
    </a>`
  );
  const importButton = $(
    `<a class="header-button netherscrolls-import-button" title="Foundry Import">
      <i class="fas fa-cloud-download-alt"></i>Foundry Import
    </a>`
  );

  exportButton.on(
    "click",
    /** Handle the registered event while handle inject foundry export button v1. */ () => {
      exportActorToNetherscrolls(actor).catch(
        /** Handle the operation failure while handle inject foundry export button v1. */ (err) => {
          console.error(`${MODULE_ID} | Foundry Export could not be completed.`, err);
        }
      );
    }
  );
  importButton.on(
    "click",
    /** Handle the registered event while handle inject foundry export button v1. */ () => {
      importActorFromNetherscrolls(actor).catch(
        /** Handle the operation failure while handle inject foundry export button v1. */ () => {}
      );
    }
  );

  const modeSlider = header.find(".mode-slider");
  const title = header.find(".window-title");
  if (modeSlider.length) {
    modeSlider.last().after(exportButton);
  } else if (title.length) {
    title.first().before(exportButton);
  } else {
    header.prepend(exportButton);
  }
  exportButton.after(importButton);
  if (getActorCharacterId(actor)) {
    const duplicateButton = $(
      '<a class="header-button netherscrolls-duplicate-button"><i class="fas fa-copy"></i>Create a duplicate</a>'
    );
    duplicateButton.on("click", () => {
      importActorFromNetherscrolls(actor, { createDuplicate: true }).catch(() => {});
    });
    importButton.after(duplicateButton);
  }
}

/** Handle inject foundry export button v2. */
function injectFoundryExportButtonV2(app, element) {
  if (!isFoundryExportButtonEnabled()) return;
  if (!isActorSheetApp(app)) return;
  if (!element?.querySelector) return;

  const actor = getActorFromApp(app);

  const header =
    element.querySelector("header.window-header") || element.querySelector(".window-header");
  if (!header) return;
  if (header.querySelector(".netherscrolls-export-button, .netherscrolls-import-button")) return;

  const exportButton = document.createElement("button");
  exportButton.type = "button";
  exportButton.classList.add("header-control", "netherscrolls-export-button");
  exportButton.title = "Foundry Export";
  exportButton.innerHTML = '<i class="fas fa-cloud-upload-alt"></i><span>Foundry Export</span>';
  exportButton.addEventListener(
    "click",
    /** Handle the user event while handle inject foundry export button v2. */ () => {
      exportActorToNetherscrolls(actor).catch(
        /** Handle the operation failure while handle inject foundry export button v2. */ (err) => {
          console.error(`${MODULE_ID} | Foundry Export could not be completed.`, err);
        }
      );
    }
  );
  const importButton = document.createElement("button");
  importButton.type = "button";
  importButton.classList.add("header-control", "netherscrolls-import-button");
  importButton.title = "Foundry Import";
  importButton.innerHTML = '<i class="fas fa-cloud-download-alt"></i><span>Foundry Import</span>';
  importButton.addEventListener(
    "click",
    /** Handle the user event while handle inject foundry export button v2. */ () => {
      importActorFromNetherscrolls(actor).catch(
        /** Handle the operation failure while handle inject foundry export button v2. */ () => {}
      );
    }
  );

  const modeSlider = header.querySelector(".mode-slider");
  const title = header.querySelector(".window-title");
  if (modeSlider) {
    modeSlider.insertAdjacentElement("afterend", exportButton);
  } else if (title) {
    title.insertAdjacentElement("beforebegin", exportButton);
  } else {
    header.prepend(exportButton);
  }
  exportButton.insertAdjacentElement("afterend", importButton);
  if (getActorCharacterId(actor)) {
    const duplicateButton = document.createElement("button");
    duplicateButton.type = "button";
    duplicateButton.classList.add("header-control", "netherscrolls-duplicate-button");
    duplicateButton.title = "Create a duplicate";
    duplicateButton.innerHTML = '<i class="fas fa-copy"></i><span>Create a duplicate</span>';
    duplicateButton.addEventListener("click", () => {
      importActorFromNetherscrolls(actor, { createDuplicate: true }).catch(() => {});
    });
    importButton.insertAdjacentElement("afterend", duplicateButton);
  }
}

export {
  injectFoundryExportButtonV1,
  injectFoundryExportButtonV2,
  installNetherscrollsSpellbookSectionOrdering,
  rerenderActorSheets,
};
