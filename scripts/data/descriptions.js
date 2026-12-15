/**
 * Render structured content and progression tables through shared HTML helpers.
 * Normalize equivalent sections before combining them so imports do not repeat descriptions.
 */
import { escapeHtml, toTrimmedStringOrNull } from "../core/utils.js";

/** Replace Netherscrolls inline references, e.g. "@NS[items.<id>]{Bag of Holding}", with their label. */
function stripNetherscrollsInlineReferences(value) {
  return String(value ?? "").replace(/@NS\[[^\]]*\](?:\{([^}]*)\})?/g, (_match, label) => label ?? "");
}

/** Normalize inferred feature title. */
function normalizeNetherscrollsInferredFeatureTitle(value) {
  const title = toTrimmedStringOrNull(
    stripNetherscrollsInlineReferences(value)
      .replace(/^[\s*\u2022\-\u2013\u2014]+/, "")
  );
  if (!title) return null;
  if (/^(?:-|\u2013|\u2014|none|n\/a|null)$/i.test(title)) return null;
  if (/^\+?\d+(?:d\d+)?$/i.test(title)) return null;
  return title;
}

/** Retrieve html value. */
function getNetherscrollsHtmlValue(value) {
  return toTrimmedStringOrNull(value) ?? "";
}

/** Handle join html sections. */
function joinNetherscrollsHtmlSections(sections) {
  const normalized = new Set();
  const uniqueSections = [];
  for (const section of sections) {
    const html = toTrimmedStringOrNull(section);
    if (!html) continue;

    const key = normalizeNetherscrollsHtmlSectionKey(html);
    if (key && normalized.has(key)) continue;
    if (key) normalized.add(key);
    uniqueSections.push(html);
  }
  return uniqueSections.join("\n");
}

/** Normalize html section key. */
function normalizeNetherscrollsHtmlSectionKey(value) {
  return stripNetherscrollsHtmlTags(value).toLowerCase().replace(/\s+/g, " ").trim();
}

/** Retrieve progression table. */
function getNetherscrollsProgressionTable(source) {
  const table =
    source?.presentation?.progressionTable ??
    source?.progressionTable ??
    source?.presentation?.progression ??
    source?.progression;
  if (!table || typeof table !== "object") return null;
  const columns = Array.isArray(table.columns) ? table.columns : [];
  const rows = Array.isArray(table.rows) ? table.rows : [];
  if (!columns.length || !rows.length) return null;
  return {
    columns,
    rows,
    spellcasting:
      table.spellcasting ??
      source?.presentation?.progressionTable?.spellcasting ??
      source?.progressionTable?.spellcasting ??
      source?.presentation?.progression?.spellcasting ??
      source?.progression?.spellcasting ??
      {},
  };
}

/** Retrieve progression column label. */
function getNetherscrollsProgressionColumnLabel(column) {
  if (typeof column === "string") return column;
  return (
    toTrimmedStringOrNull(
      column?.label ?? column?.title ?? column?.name ?? column?.key ?? column?.id
    ) ?? ""
  );
}

/** Format progression cell. */
function formatNetherscrollsProgressionCell(value) {
  if (Array.isArray(value))
    return value.map(formatNetherscrollsProgressionCell).filter(Boolean).join(", ");
  if (value && typeof value === "object") {
    if (value.name || value.title) return toTrimmedStringOrNull(value.name ?? value.title) ?? "";
    return Object.values(value).map(formatNetherscrollsProgressionCell).filter(Boolean).join(", ");
  }
  return String(value ?? "");
}

/** Render blocks. */
function renderNetherscrollsBlocks(blocks) {
  if (!Array.isArray(blocks)) return "";
  return blocks.map(renderNetherscrollsBlock).filter(Boolean).join("\n");
}

/** Render block. */
function renderNetherscrollsBlock(block) {
  const type = toTrimmedStringOrNull(block?.type)?.toLowerCase();
  if (type === "p" || Array.isArray(block?.paragraphs)) {
    return (Array.isArray(block?.paragraphs) ? block.paragraphs : [])
      .map(
        /** Transform each entry while render block. */ (paragraph) =>
          `<p>${escapeHtml(String(paragraph ?? ""))}</p>`
      )
      .join("");
  }
  if (["heading", "h1", "h2", "h3", "h4"].includes(type)) {
    return `<h2>${escapeHtml(String(block?.text ?? block?.title ?? ""))}</h2>`;
  }
  if (type === "list") return renderNetherscrollsListBlock(block);
  if (type === "table") return renderNetherscrollsTableBlock(block);
  if (type === "html") return getNetherscrollsHtmlValue(block?.html);
  return "";
}

/** Render list block. */
function renderNetherscrollsListBlock(block) {
  const items = Array.isArray(block?.items) ? block.items : [];
  if (!items.length) return "";
  const tag = block?.ordered ? "ol" : "ul";
  const html = items
    .map(
      /** Transform each entry while render list block. */ (item) => {
        const paragraphs = Array.isArray(item?.paragraphs)
          ? item.paragraphs
          : [item?.text ?? item?.title ?? item];
        const content = paragraphs
          .map(
            /** Transform each entry while render list block. */ (paragraph) =>
              escapeHtml(String(paragraph ?? ""))
          )
          .filter(Boolean)
          .join("<br>");
        return content ? `<li>${content}</li>` : "";
      }
    )
    .filter(Boolean)
    .join("");
  return html ? `<${tag}>${html}</${tag}>` : "";
}

/** Render table block. */
function renderNetherscrollsTableBlock(block) {
  const columns = Array.isArray(block?.columns) ? block.columns : [];
  const headerRows = Array.isArray(block?.header) ? block.header : [];
  const rows = Array.isArray(block?.rows) ? block.rows : [];
  if (!columns.length && !headerRows.length && !rows.length) return "";

  const headerSource = headerRows.length ? headerRows : columns.length ? [columns] : [];
  const header = headerSource.length
    ? `<thead>${headerSource.map(/** Transform each entry while render table block. */ (row) => `<tr>${renderNetherscrollsTableCells(row, "th")}</tr>`).join("")}</thead>`
    : "";
  const body = rows.length
    ? `<tbody>${rows.map(/** Transform each entry while render table block. */ (row) => `<tr>${renderNetherscrollsTableCells(row, "td")}</tr>`).join("")}</tbody>`
    : "";
  return `<table>${header}${body}</table>`;
}

/** Render table cells. */
function renderNetherscrollsTableCells(row, tag) {
  const cells = Array.isArray(row) ? row : [row];
  return cells
    .map(
      /** Transform each entry while render table cells. */ (cell) =>
        `<${tag}>${escapeHtml(formatNetherscrollsProgressionCell(cell))}</${tag}>`
    )
    .join("");
}

/** Retrieve blocks text. */
function getNetherscrollsBlocksText(blocks) {
  if (!Array.isArray(blocks)) return "";
  return blocks.map(getNetherscrollsBlockText).filter(Boolean).join(" ");
}

/** Retrieve block text. */
function getNetherscrollsBlockText(block) {
  const type = toTrimmedStringOrNull(block?.type)?.toLowerCase();
  if (["heading", "h1", "h2", "h3", "h4"].includes(type)) {
    return toTrimmedStringOrNull(block?.text ?? block?.title ?? block?.name) ?? "";
  }
  if (type === "html") return stripNetherscrollsHtmlTags(block?.html);
  if (Array.isArray(block?.paragraphs))
    return block.paragraphs
      .map(
        /** Transform each entry while retrieve block text. */ (paragraph) =>
          String(paragraph ?? "")
      )
      .join(" ");
  if (type === "list" && Array.isArray(block?.items)) {
    return block.items
      .map(
        /** Transform each entry while retrieve block text. */ (item) =>
          Array.isArray(item?.paragraphs) ? item.paragraphs : [item?.text ?? item?.title ?? item]
      )
      .flat()
      .map(
        /** Transform each entry while retrieve block text. */ (paragraph) =>
          String(paragraph ?? "")
      )
      .join(" ");
  }
  if (type === "table") {
    return [block?.columns, block?.header, block?.rows]
      .flat(3)
      .map(/** Transform each entry while retrieve block text. */ (cell) => String(cell ?? ""))
      .join(" ");
  }
  return "";
}

/** Extract first html heading title. */
function extractNetherscrollsFirstHtmlHeadingTitle(value) {
  const html = getNetherscrollsHtmlValue(value);
  if (!html) return null;
  const match = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(html);
  return match
    ? normalizeNetherscrollsInferredFeatureTitle(stripNetherscrollsHtmlTags(match[1]))
    : null;
}

/** Handle strip html tags. */
function stripNetherscrollsHtmlTags(value) {
  const raw = toTrimmedStringOrNull(value);
  if (!raw) return "";
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Reduce text to its letters and digits, so markup, reference links and punctuation do not matter. */
function getNetherscrollsComparableText(value) {
  return stripNetherscrollsHtmlTags(value)
    .replace(/&amp;/gi, "&")
    .replace(/[@&]\w+\[([^\]]*)\](?:\{([^}]*)\})?/g, (_match, target, label) => label ?? target)
    // Left behind where the API flattened a rollable table to text.
    .replace(/\bOpen RollTable\b.*$/i, "")
    .replace(/&(?:[a-z]+|#\w+);/gi, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+]+/gu, "");
}

/** Tell whether another text already says all of this one: as a whole, or sentence by sentence. */
function isNetherscrollsTextRepeated(value, other) {
  const text = getNetherscrollsComparableText(value);
  const known = getNetherscrollsComparableText(other);
  if (!text || !known) return false;
  if (text === known) return true;
  // A word or two can appear in a longer text without repeating it.
  if (text.length < 15) return false;
  return (
    known.includes(text) ||
    stripNetherscrollsHtmlTags(value)
      .split(/(?<=[.!?])\s+/)
      .every((sentence) => known.includes(getNetherscrollsComparableText(sentence)))
  );
}

// The API ends a description with a marked "Features" section that restates each feature's rules,
// usually the paragraphs just above it. Keep a feature's rules only where they are new, and its
// list of rolls, uses and costs always. The markers stay: the API replaces the section by them.
function removeNetherscrollsRepeatedFeatureText(html) {
  const section =
    /(<!-- netherscrolls:item-features:start -->)([\s\S]*?)(<!-- netherscrolls:item-features:end -->)/;
  const match = section.exec(html);
  if (!match) return html;
  const [heading, ...features] = match[2].split(/(?=<h3>)/);
  let known = html.replace(section, "");
  const kept = [];
  for (const feature of features) {
    const parts = /^(<h3>[\s\S]*?<\/h3>)([\s\S]*?)(<ul>(?:(?!<ul>)[\s\S])*<\/ul>)?\s*$/.exec(feature);
    if (!parts) {
      kept.push(feature);
      continue;
    }
    const [, title, rules, details = ""] = parts;
    // Only plain paragraphs can be dropped one by one without breaking the markup around them.
    const isPlain = !/<(?!\/?(?:p|br|em|strong|b|i|span|a)\b)/i.test(rules);
    const paragraphs = isPlain ? rules.split(/(?=<p\b)|\n\s*\n/) : [rules];
    const fresh = paragraphs.filter((paragraph) => {
      if (isNetherscrollsTextRepeated(paragraph, known)) return false;
      known += ` ${paragraph}`;
      return Boolean(stripNetherscrollsHtmlTags(paragraph));
    });
    if (fresh.length === paragraphs.length) kept.push(feature);
    else if (fresh.length || details) kept.push(`${title}${fresh.join("\n\n")}${details}\n`);
  }
  const replacement = kept.length ? match[1] + heading + kept.join("") + match[3] : "";
  return html.replace(section, () => replacement).trimEnd();
}

/** Show a race's traits on its Item; the API sends them beside the race's own description. */
function appendNetherscrollsRaceTraits(system, row) {
  const description = toTrimmedStringOrNull(system.description?.value) ?? "";
  const known = normalizeNetherscrollsHtmlSectionKey(description);
  const traits = (Array.isArray(row?.features) ? row.features : [])
    .filter((feature) => {
      const text = normalizeNetherscrollsHtmlSectionKey(feature?.description);
      return text && !known.includes(text);
    })
    .map(
      (feature) =>
        `<h3>${escapeHtml(toTrimmedStringOrNull(feature.name) ?? "Trait")}</h3>\n${feature.description}`
    );
  if (!traits.length) return;
  system.description = {
    ...(system.description ?? {}),
    value: [description, "<h2>Traits</h2>", ...traits].filter(Boolean).join("\n"),
  };
}

export {
  stripNetherscrollsInlineReferences,
  appendNetherscrollsRaceTraits,
  extractNetherscrollsFirstHtmlHeadingTitle,
  formatNetherscrollsProgressionCell,
  getNetherscrollsBlocksText,
  getNetherscrollsHtmlValue,
  getNetherscrollsProgressionColumnLabel,
  getNetherscrollsProgressionTable,
  isNetherscrollsTextRepeated,
  joinNetherscrollsHtmlSections,
  normalizeNetherscrollsInferredFeatureTitle,
  removeNetherscrollsRepeatedFeatureText,
  renderNetherscrollsBlocks,
  stripNetherscrollsHtmlTags,
};
