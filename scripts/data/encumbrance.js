const NS_LOAD_LEVELS = {
  normal: ["Normal", ""],
  encumbered: ["Encumbered", "-10 ft movement speed"],
  heavilyEncumbered: [
    "Heavily encumbered",
    "−20 ft movement speed, disadvantage on STR, DEX and CON ability checks, attack rolls and saving throws",
  ],
  overCapacity: ["Over capacity", "Cannot carry normally"],
};

function getNetherscrollsEncumbranceRule(campaign) {
  return campaign?.customRules?.find(
    (rule) => rule.active === true && rule.configuration?.type === "encumbrance"
  )?.configuration ?? null;
}

function getNetherscrollsCapacity(strength, rule) {
  if (rule.mode === "simple") return strength * 15;
  if (rule.mode !== "custom") return null;
  const table = rule.multipliers ?? { 13: 10, 14: 12, 18: 15 };
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  if (!keys.length) return null;
  const key = keys.findLast((score) => score <= strength) ?? keys[0];
  return strength * table[key];
}

function calculateNetherscrollsEncumbrance(actor, rule) {
  if (!rule) return null;
  const strength = actor.system?.abilities?.str?.value;
  if (!Number.isFinite(strength)) return null;
  const capacity = getNetherscrollsCapacity(Math.max(0, strength), rule);
  if (!Number.isFinite(capacity)) return null;
  const currency = actor.system.currency ?? {};
  const coins = ["cp", "sp", "ep", "gp", "pp"].reduce(
    (sum, key) => sum + Math.max(0, Number(currency[key]) || 0), 0
  );
  let weight = coins * (rule.weightPerCoin ?? 0.02);
  // Owned items already include container contents. Use per-copy weights exactly once.
  for (const item of actor.items ?? []) {
    const system = item.system;
    const amount = system?.weight;
    if (amount == null) continue;
    const pounds = Number(amount.value ?? amount) || 0;
    const factor = amount.units === "kg" ? 1 / 0.45359237 : amount.units === "ton" ? 2000 : 1;
    weight += pounds * factor * (system.quantity ?? 1);
  }
  const heavy = capacity * (rule.heavilyEncumbered?.multiplier ?? 2);
  const over = capacity * (rule.overCapacity?.multiplier ?? 5);
  // Ignore floating point noise at decimal thresholds, without rounding to the displayed weight.
  const tolerance = Number.EPSILON * Math.max(weight, over) * 8;
  let level = "normal";
  if (weight > capacity + tolerance) {
    if (weight + tolerance >= over) level = "overCapacity";
    else if (weight + tolerance >= heavy) level = "heavilyEncumbered";
    else level = "encumbered";
  }
  const [label, fallback] = NS_LOAD_LEVELS[level];
  const penalty = level === "normal" ? "" : (rule[level]?.penalty ?? fallback);
  return { weight, capacity, heavy, over, level, label, penalty };
}

export { calculateNetherscrollsEncumbrance, getNetherscrollsEncumbranceRule };
