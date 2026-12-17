import { MODULE_ID } from "../core/constants.js";
import {
  getNetherscrollsMeaning,
  getNetherscrollsRationCount,
  isNetherscrollsMeaningEnabled,
  saveNetherscrollsCounter,
} from "../data/counters.js";

const NETHERSCROLLS_COINS = {
  pp: ["#A8D4F2", "#497FBA"],
  gp: ["#E9BF51", "#96651D"],
  sp: ["#C5CEDB", "#6B7C91"],
  cp: ["#C98B5E", "#784629"],
};

function arrangeNetherscrollsCurrency(row) {
  let resources = row.querySelector(".ns-resources");
  let coins = row.querySelector(".ns-coins");
  if (!resources) {
    resources = document.createElement("div");
    resources.className = "ns-resources";
    coins = document.createElement("div");
    coins.className = "ns-coins";
    row.append(resources, coins);
  }
  // Keep the system inputs and their listeners, including custom denominations.
  const order = ["pp", "gp", "ep", "sp", "cp"];
  const inputs = Array.from(row.querySelectorAll('input[name^="system.currency."]'));
  const denomination = (input) => input.name.slice("system.currency.".length);
  inputs.sort((a, b) => order.indexOf(denomination(a)) - order.indexOf(denomination(b)));
  for (const input of inputs) {
    const label = input.closest("label");
    if (!label) continue;
    const key = denomination(input);
    if (key === "ep") label.hidden = Number(input.value) === 0;
    if (label.parentElement === coins) continue;
    const colors = NETHERSCROLLS_COINS[key];
    if (colors) {
      const [fill, outline] = colors;
      const oldIcon = label.querySelector("i.currency");
      label.dataset.tooltip = oldIcon?.dataset.tooltip ?? label.getAttribute("aria-label") ?? key;
      oldIcon?.remove();
      label.insertAdjacentHTML("afterbegin", `
        <svg aria-hidden="true" viewBox="0 0 40 40" fill="${fill}" stroke="${outline}" stroke-width="2">
          <circle cx="20" cy="20" r="19"/>
          <circle cx="20" cy="20" r="15" stroke-width="1.5"/>
          <path d="M20 9 26 20 20 31 14 20Z" stroke-linejoin="round"/>
          <path d="M9 12Q12 8 17 7" fill="none" stroke="white" stroke-opacity=".8" stroke-linecap="round"/>
        </svg>`);
    }
    coins.append(label);
  }
  return resources;
}

function renderNetherscrollsCounters(app, html) {
  const actor = app.actor ?? app.document ?? app.object;
  if (actor?.type !== "character") return;
  const root = html?.querySelector ? html : html?.[0];
  const coin = root?.querySelector?.('input[name^="system.currency."]');
  const row = coin?.closest("section.currency, .currency");
  if (!row) return;
  row.classList.add("ns-counter-row");
  const resources = arrangeNetherscrollsCurrency(row);
  const readOnly = !actor.isOwner || app.isEditable === false || coin.readOnly || coin.disabled;
  const counters = [
    ["meaning", "Meaning", getNetherscrollsMeaning],
    ["rations", "Rations", getNetherscrollsRationCount],
  ];
  for (const [key, title, read] of counters) {
    let label = row.querySelector(`[data-ns-counter="${key}"]`);
    if (key === "meaning" && !isNetherscrollsMeaningEnabled(actor)) {
      label?.remove();
      continue;
    }
    if (!label) {
      label = document.createElement("label");
      label.dataset.nsCounter = key;
      label.dataset.tooltip = title;
      label.setAttribute("aria-label", title);
      const icon = document.createElement("img");
      icon.src = `modules/${MODULE_ID}/assets/${key}.svg`;
      icon.alt = "";
      // No name: the sheet's regular form submission must never write these into system.currency.
      const input = document.createElement("input");
      input.type = "text";
      input.inputMode = "numeric";
      input.className = "uninput always-interactive";
      input.setAttribute("aria-label", title);
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        input.blur();
      });
      input.addEventListener("change", async (event) => {
        event.stopPropagation();
        const text = input.value.trim();
        const previous = read(actor) ?? 0;
        const amount = Number(text.replace(/^=/, ""));
        const value = /^[+-]/.test(text) ? previous + amount : amount;
        if (input.readOnly || !actor.isOwner || !/^[+=-]?\d+$/.test(text) ||
            !Number.isSafeInteger(value) || value < 0 || value === previous) {
          input.value = String(previous);
          return;
        }
        input.value = String(value);
        input.disabled = true;
        try {
          await saveNetherscrollsCounter(actor, key, value);
        } catch (error) {
          ui.notifications.error(`Could not save ${title}: ${error.message ?? error}`);
        } finally {
          input.disabled = false;
          input.value = String(read(actor) ?? 0);
        }
      });
      label.append(icon, input);
      if (key === "meaning") resources.prepend(label);
      else resources.append(label);
    }
    const field = label.querySelector("input");
    field.readOnly = Boolean(readOnly);
    if (!field.disabled && document.activeElement !== field) field.value = String(read(actor) ?? 0);
  }
}

export { renderNetherscrollsCounters };
