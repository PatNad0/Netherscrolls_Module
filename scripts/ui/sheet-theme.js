import { getActorNetherscrollsGuildId, requestNetherscrollsJson } from "../api/client.js";
import { MODULE_ID, NETHERSCROLLS_CAMPAIGNS_ENDPOINT } from "../core/constants.js";
import { getNetherscrollsApiKey } from "../core/settings.js";
import { getActorCharacterId } from "../data/references.js";

const nsSheetFonts = {
  cinzel: '"Cinzel", "Palatino Linotype", "Book Antiqua", Georgia, serif',
  garamond: '"EB Garamond", Garamond, "Palatino Linotype", Georgia, serif',
  lora: 'Lora, Georgia, "Times New Roman", serif',
  system: 'system-ui, sans-serif',
};
const nsSheetImages = new WeakMap();
const nsSheetBackgrounds = new WeakMap();
const nsSheetPreferences = new Map();
const nsSheetThemeClasses = ["themed", "theme-light", "theme-dark"];
const nsSheetOriginalClasses = new WeakMap();

function nsSheetPercent(value, fallback = 100) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : fallback;
}

function nsSheetColor(value, fallback, opacity) {
  const hex = typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
  return hex + Math.round(255 * nsSheetPercent(opacity) / 100).toString(16).padStart(2, "0");
}

function getNetherscrollsSheetPalette(theme) {
  const background = nsSheetColor(theme.backgroundColor, "#F3E9D2", theme.backgroundColorOpacityPct);
  const border = nsSheetColor(theme.borderColor, "#C9B08A", theme.borderColorOpacityPct);
  const ink = nsSheetColor(theme.textColor, "#2F2A22", theme.textColorOpacityPct);
  const font = Object.hasOwn(nsSheetFonts, theme.fontStyle) ? theme.fontStyle : "cinzel";
  return {
    "--ns-paper": background.slice(0, 7),
    "--ns-wash": background,
    "--ns-edge": border,
    "--ns-ink": ink,
    "--ns-face": nsSheetFonts[font],
    "--ns-caps": font === "cinzel" ? "small-caps" : "normal",
    "--ns-image-opacity": String(nsSheetPercent(theme.backgroundImageOpacityPct, 35) / 100),
  };
}

function nsSheetLuminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

// dnd5e keeps separate light and dark values for details the palette does not name. Follow the
// Netherscrolls colours instead of the user's Foundry setting, or dark panels end up under dark text.
function setNetherscrollsSheetBase(root, palette) {
  if (!nsSheetOriginalClasses.has(root)) {
    nsSheetOriginalClasses.set(root, nsSheetThemeClasses.filter((name) => root.classList.contains(name)));
  }
  const dark = nsSheetLuminance(palette["--ns-ink"]) > nsSheetLuminance(palette["--ns-paper"]);
  root.classList.remove("theme-light", "theme-dark");
  root.classList.add("themed", dark ? "theme-dark" : "theme-light");
}

// The private key is part of the imported theme. Signed URLs only live in this browser session.
// GET /characters/:id/background/signed refuses API keys, so this uses the Foundry campaign route.
function getNetherscrollsSheetImage(actor, key) {
  const id = getActorCharacterId(actor);
  const campaignId = actor.flags?.netherscrolls?.campaignId ??
    actor.flags?.[MODULE_ID]?.nativeCharacter?.campaignId;
  if (!id || !campaignId || !actor.isOwner || !getNetherscrollsApiKey()) return null;
  const guildId = getActorNetherscrollsGuildId(actor) || undefined;
  const cached = nsSheetImages.get(actor);
  if (cached?.id === id && cached.key === key && cached.guildId === guildId && cached.until > Date.now())
    return cached.pending;

  const entry = { id, key, guildId, until: Infinity };
  const url = `${NETHERSCROLLS_CAMPAIGNS_ENDPOINT}/${encodeURIComponent(campaignId)}/characters/${
    encodeURIComponent(id)}/background/signed?expires=3600`;
  entry.pending = requestNetherscrollsJson(url, {
    guildId, cache: "no-store", operation: "Sheet background",
  }).then(({ data }) => {
    const image = new URL(data.url);
    if (image.protocol !== "https:" || (data.key && data.key !== key)) throw new Error("The signed image does not match this sheet.");
    entry.until = Date.now() + Math.max(0, (Number(data.expiresIn) || 300) - 30) * 1000;
    return image.href;
  }).catch((error) => {
    console.warn(`${MODULE_ID} | Sheet background could not be loaded.`, error);
    entry.until = Date.now() + 60_000;
    return null;
  });
  nsSheetImages.set(actor, entry);
  return entry.pending;
}

function setNetherscrollsSheetBackground(root, pending) {
  if (pending && nsSheetBackgrounds.get(root) === pending) return;
  nsSheetBackgrounds.set(root, pending);
  root.style.removeProperty("--ns-sheet-image");
  pending?.then((url) => {
    if (url && nsSheetBackgrounds.get(root) === pending)
      root.style.setProperty("--ns-sheet-image", `url(${JSON.stringify(url)})`);
  });
}

function clearNetherscrollsSheetTheme(root) {
  if (!root.classList.contains("ns-sheet-theme")) return;
  root.classList.remove("ns-sheet-theme", ...nsSheetThemeClasses);
  root.classList.add(...(nsSheetOriginalClasses.get(root) ?? []));
  nsSheetOriginalClasses.delete(root);
  for (const name of Object.keys(getNetherscrollsSheetPalette({}))) root.style.removeProperty(name);
  setNetherscrollsSheetBackground(root, null);
}

function renderNetherscrollsSheetTheme(app, html) {
  const actor = app.actor ?? app.document ?? app.object;
  if (actor?.type !== "character") return;
  const element = html?.querySelector ? html : html?.[0];
  const root = element?.closest?.(".application, .window-app") ?? element;
  const header = root?.querySelector?.(".window-header");
  if (!header) return;
  const theme = actor.flags?.[MODULE_ID]?.nativeCharacter?.sheetTheme;
  let button = header.querySelector(".ns-sheet-toggle");
  if (!theme || typeof theme !== "object" || Array.isArray(theme) || actor.limited) {
    button?.remove();
    clearNetherscrollsSheetTheme(root);
    return;
  }

  const key = [MODULE_ID, "sheet", game.world?.id, game.user?.id, actor.uuid ?? actor.id].join(":");
  let enabled = nsSheetPreferences.get(key);
  if (enabled === undefined) {
    try {
      enabled = localStorage.getItem(key) !== "default";
    } catch {
      enabled = true;
    }
  }

  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "ns-sheet-toggle always-interactive";
    button.setAttribute("role", "switch");
    button.setAttribute("aria-label", "NS sheet appearance");
    button.innerHTML = '<span inert><i class="fa-solid fa-scroll"></i></span>';
    for (const event of ["pointerdown", "dblclick"]) {
      button.addEventListener(event, (e) => e.stopPropagation());
    }
    header.append(button);
  }

  const apply = () => {
    button.setAttribute("aria-checked", String(enabled));
    button.dataset.tooltip = enabled ? "Switch to default sheet" : "Switch to NS sheet";
    if (!enabled) return clearNetherscrollsSheetTheme(root);
    root.classList.add("ns-sheet-theme");
    const palette = getNetherscrollsSheetPalette(theme);
    for (const [name, value] of Object.entries(palette)) root.style.setProperty(name, value);
    setNetherscrollsSheetBase(root, palette);
    const imageKey = palette["--ns-image-opacity"] !== "0" && theme.backgroundImageKey;
    setNetherscrollsSheetBackground(root, imageKey ? getNetherscrollsSheetImage(actor, imageKey) : null);
  };
  button.onclick = (event) => {
    event.stopPropagation();
    enabled = !enabled;
    nsSheetPreferences.set(key, enabled);
    try {
      localStorage.setItem(key, enabled ? "ns" : "default");
    } catch {
      // Keep the session preference if this browser blocks storage.
    }
    apply();
  };
  apply();
}

export { renderNetherscrollsSheetTheme };
