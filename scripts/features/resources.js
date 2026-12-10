/**
 * Write owned D&D5e activities and their shared resource links during character import.
 */

/** Create native feature resources. */
function createNativeFeatureResources({ MODULE, NS, build, clone, definition, list, number }) {
  /** Give related activities the same resource identity while keeping different class and item sources distinct. */
  function identity(item, feature) {
    const meta = item.flags?.[MODULE] ?? {},
      ns = item.flags?.netherscrolls ?? {};
    const type = meta.parentSubclassNetherscrollsId
      ? "subclass"
      : meta.parentClassNetherscrollsId
        ? "class"
        : ["feat", "race", "background"].includes(item.type)
          ? item.type
          : "item";
    const source =
      meta.parentSubclassNetherscrollsId || meta.parentClassNetherscrollsId || ns.itemId || ns.id;
    if (feature.consumption?.target === "item") return `${type}:${source}:item`;
    if (feature.usage?.pool === "channel-divinity") return "character:pool:channel-divinity";
    if (feature.usage?.pool)
      return `class:${meta.parentClassNetherscrollsId || source}:pool:${feature.usage.pool}`;
    return `${type}:${source}:${feature._id ?? feature.id}`;
  }

  /** Choose a stable provider for each shared pool so spending it cannot move its ownership on the next preparation. */
  function plan(actor, seed) {
    let fallbackValues;
    const rows = [],
      pools = new Map(),
      levels = NS.foundry.levelsOf(actor);
    for (const item of list(actor.items))
      for (const activity of list(item.system?.activities)) {
        const feature = definition(activity);
        if (!feature) continue;
        const scope = { ...levels, ...NS.foundry.ownerScope(item, levels) };
        const original = activity.toObject ? activity.toObject() : clone(activity);
        let prepared;
        try {
          prepared = build(feature, original, scope);
        } catch {
          // Some service-only references have no roll-data path. Bind just those
          // references at import; ability, proficiency and class rolls stay live.
          try {
            fallbackValues ??= NS.foundry.collectState(actor).result.values;
            scope.fallbackValues = fallbackValues;
            prepared = build(feature, original, scope);
          } catch (error) {
            console.warn(`Character import: ${item.name} / ${activity.name} needs manual configuration.`, error);
            continue;
          }
        }
        prepared.flags[MODULE] = { ...prepared.flags[MODULE], nativeFeature: clone(feature) };
        const key = identity(item, feature),
          row = { item, activity, feature, prepared, key, scope };
        rows.push(row);
        if (!feature.usage && feature.consumption?.target !== "item") continue;
        if (seed) prepared.uses.spent = number(seed.get(key));
        if (feature.usage?.unlimitedFromLevel) {
          const target = prepared.consumption.targets[0];
          const level = NS.referenceToFoundry("class.level", scope);
          target.value = `(${target.value}) * min(1, max(0, ${feature.usage.unlimitedFromLevel} - ${level}))`;
          if (scope.classLevel >= feature.usage.unlimitedFromLevel) prepared.consumption.scaling.allowed = false;
        }
        if (feature.usage?.pool || feature.consumption?.target === "item") {
          const group = pools.get(key) ?? [];
          group.push(row);
          pools.set(key, group);
        }
      }
    // A feature with its own uses becomes its item's provider when it is the item's only usage
    // feature, so the sheet shows editable uses (as for pooled features like Flash of Genius).
    const usageRows = new Map();
    for (const row of rows) {
      if (!row.feature.usage) continue;
      const id = row.item.id ?? row.item._id;
      usageRows.set(id, [...(usageRows.get(id) ?? []), row]);
    }
    for (const group of usageRows.values()) {
      const [row] = group;
      if (group.length !== 1 || pools.has(row.key) || row.feature.usage.pool) continue;
      if (!row.prepared.consumption.targets[0]) continue;
      row.prepared.consumption.targets[0].type = "itemUses";
      pools.set(row.key, [row]);
    }
    for (const [key, group] of pools) {
      // Keep the same provider across preparations, including after the pool is spent.
      const provider =
        group.find(
          /** Find the matching entry while handle plan. */ (r) =>
            r.item.flags?.[MODULE]?.nativePoolKey === key
        ) ??
        [...group].sort(
          /** Order the entries while handle plan. */ (a, b) =>
            String(a.item.id ?? a.item._id).localeCompare(String(b.item.id ?? b.item._id))
        )[0];
      const itemPool = provider.feature.consumption?.target === "item";
      const data = itemPool
        ? clone(provider.item.system.uses)
        : clone(provider.prepared.uses);
      if (!itemPool) {
        const maxima = [...new Set(group.map(row => row.prepared.uses.max))];
        data.max = maxima.length > 1 ? `max(${maxima.join(", ")})` : maxima[0];
      }
      data.spent = seed.has(key) || !itemPool
        ? number(seed.get(key))
        : number(provider.item._source?.system?.uses?.spent ?? provider.item.system.uses?.spent);
      provider.pool = data;
      for (const row of group) {
        row.prepared.uses = { spent: 0, max: "", recovery: [] };
        row.prepared.consumption.targets[0].target = provider.item.id ?? provider.item._id;
        // D&D5e validates the cost against the provider's current uses when spent.
        row.prepared.consumption.scaling.max = "";
      }
    }
    return rows;
  }

  /** Handle source activity. */
  function sourceActivity(prepared) {
    const data = clone(prepared);
    delete data.uses.value;
    if (data.save?.dc) delete data.save.dc.value;
    data.uses.max = String(data.uses.max);
    return data;
  }

  /** Wire scoped DC bonuses once. D&D5e then applies the effects and evaluates the saved formulas. */
  async function linkSaveDCBonuses(actor, updates) {
    const groups = new Map();
    const items = list(actor.items);
    for (const effect of [...list(actor.effects), ...items.flatMap(item => list(item.effects))]) {
      const entry = effect.flags?.netherscrolls?.nativeEffect;
      const id = NS.scopedSaveDC(entry);
      if (id && list(effect.system?.changes ?? effect.changes).some(change =>
        change.key === `flags.world.saveDCBonuses.${id}`
      )) groups.set(id, entry.filters);
    }
    if (!groups.size) return;
    const defaults = Object.fromEntries([...groups.keys()].map(id => [id, 0]));
    await actor.update({ "flags.world.saveDCBonuses": defaults }, { render: false });
    for (const item of items) {
      const ns = item.flags?.netherscrolls;
      const sourceClass = items.find(cls => cls.type === "class" && ns?.classId &&
        cls.flags?.netherscrolls?.id === ns.classId);
      const declaredClass = Object.hasOwn(ns ?? {}, "classId");
      const spellClass = item.type !== "spell" ? null : declaredClass
        ? sourceClass?.system?.identifier ?? ns.classId
        : item.system?.classIdentifier || item.system?.sourceItem?.split?.("class:")[1] || ns?.castAsClass;
      for (const activity of list(item.system?.activities)) {
        if (!activity.save?.dc) continue;
        const flags = activity.flags?.netherscrolls ?? {};
        const feature = definition(activity);
        const featureTags = [
          ...list(flags.featureTags ?? flags.tags ?? ns?.featureTags ?? item.flags?.[MODULE]?.tags),
          feature?.usage?.pool,
        ].filter(Boolean);
        const context = { spellClass, featureTags };
        const terms = [...groups].filter(([, filters]) => NS.matchesFilters(filters, context))
          .map(([id]) => `@flags.world.saveDCBonuses.${id}`);
        if (!terms.length) continue;
        const itemId = item.id ?? item._id;
        const update = updates.get(itemId) ?? { _id: itemId };
        const path = `system.activities.${activity.id ?? activity._id}`;
        const dc = update[path]?.save?.dc ?? activity.save.dc;
        const bonus = String(dc.bonus ?? "");
        const additions = terms.filter(term => !bonus.includes(term));
        if (!additions.length) continue;
        const formula = [bonus && `(${bonus})`, ...additions].filter(Boolean).join(" + ");
        if (update[path]) dc.bonus = formula;
        else update[`${path}.save.dc.bonus`] = formula;
        updates.set(itemId, update);
      }
    }
  }

  /** Persist activity formulas, initial usage, and shared providers once at import. */
  async function initializeActor(actor, character) {
    for (const item of list(actor.items))
      for (const activity of list(item.system?.activities)) {
        const feature = definition(activity);
        if (!feature || feature.id || feature._id) continue;
        const sourceId = item.flags?.netherscrolls?.itemId ?? item.flags?.netherscrolls?.id;
        const bytes = new TextEncoder().encode(`${sourceId}:${feature.sourcePath}`);
        const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
        feature.id = Array.from(
          new Uint8Array(digest),
          /** Perform the callback while initialize actor. */ (byte) =>
            byte.toString(16).padStart(2, "0")
        )
          .join("")
          .slice(0, 24);
      }
    const seed = new Map(
      (character.featureUsage ?? []).map(
        /** Transform each entry while initialize actor. */ (row) => [row.key, row.spent]
      )
    );
    const updates = new Map();
    for (const row of plan(actor, seed)) {
      const id = row.item.id ?? row.item._id,
        update = updates.get(id) ?? { _id: id };
      const activity = sourceActivity(row.prepared);
      update[`system.activities.${row.activity.id ?? row.activity._id}`] = activity;
      if (row.pool) {
        update["system.uses"] = { ...row.pool, max: String(row.pool.max) };
        delete update["system.uses"].value;
        update[`flags.${MODULE}.nativePoolKey`] = row.key;
      } else if (row.feature.usage?.pool && !update["system.uses"])
        update["system.uses"] = { spent: 0, max: "", recovery: [] };
      updates.set(id, update);
    }
    await linkSaveDCBonuses(actor, updates);
    if (updates.size)
      await actor.updateEmbeddedDocuments("Item", [...updates.values()], { render: false });
  }

  return { identity, initializeActor };
}

export { createNativeFeatureResources };
