import { fetchNetherscrollsEncumbranceRule } from "../api/campaigns.js";
import { MODULE_ID } from "../core/constants.js";
import { calculateNetherscrollsEncumbrance } from "../data/encumbrance.js";

const nsLoadRequests = new WeakMap();
const nsPounds = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

function displayNetherscrollsEncumbrance(card, actor, rule) {
  const state = calculateNetherscrollsEncumbrance(actor, rule);
  let meter = card.querySelector(".ns-load");
  if (!state) {
    meter?.remove();
    return;
  }
  if (!meter) {
    meter = document.createElement("div");
    meter.className = "ns-load";
    meter.innerHTML = `<div class="ns-load-bar" role="meter" aria-label="Carried weight" aria-valuemin="0">
      <span class="ns-load-weight"></span><strong></strong>
    </div><div class="ns-load-penalty"></div>`;
    card.append(meter);
  }
  const { weight, capacity, heavy, over, label, level, penalty } = state;
  const bar = meter.querySelector(".ns-load-bar");
  const text = `${nsPounds.format(weight)} / ${nsPounds.format(capacity)} lb`;
  const percent = capacity ? Math.min(100, 100 * weight / capacity) : weight ? 100 : 0;
  meter.dataset.level = level;
  bar.style.setProperty("--ns-load-percent", `${percent}%`);
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", String(percent));
  bar.setAttribute("aria-valuetext", `${text}, ${label}`);
  bar.title = `Heavily encumbered at ${nsPounds.format(heavy)} lb\nOver capacity at ${nsPounds.format(over)} lb`;
  bar.querySelector(".ns-load-weight").textContent = text;
  bar.querySelector("strong").textContent = level === "normal" ? "" : label;
  meter.querySelector(".ns-load-penalty").textContent = penalty;
}

async function renderNetherscrollsEncumbrance(app, html) {
  const actor = app.actor ?? app.document ?? app.object;
  if (actor?.type !== "character") return;
  const root = html?.querySelector ? html : html?.[0];
  const card = root?.querySelector?.('[data-tab="inventory"] .top > .encumbrance');
  if (!card) return;
  const flags = actor.flags?.[MODULE_ID];
  const link = actor.flags?.netherscrolls;
  const campaignId = link?.campaignId ?? flags?.nativeCharacter?.campaignId;
  const saved = flags?.encumbranceRules?.find((row) => row.campaignId === campaignId);
  const request = {};
  nsLoadRequests.set(card, request);
  displayNetherscrollsEncumbrance(card, actor, saved?.configuration);
  if (!campaignId || !game.user?.isGM) return;
  const rule = await fetchNetherscrollsEncumbranceRule(campaignId, link?.guildId);
  if (rule !== undefined && nsLoadRequests.get(card) === request)
    displayNetherscrollsEncumbrance(card, actor, rule);
}

export { renderNetherscrollsEncumbrance };
