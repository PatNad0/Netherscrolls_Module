/**
 * Expire active effects across world actors and synthetic token actors.
 * Keep source ownership and combat boundaries explicit when responding to rest and turn events.
 */
import { isNativeEffectExpired } from "./collection.js";

/** Create foundry effect lifecycle. */
function createFoundryEffectLifecycle({ MODULE, NS, list, report }) {
  const effectsByActor = new Map();
  const pendingTurns = new WeakMap();
  let initialized = false;

  /** Handle world actors. */
  function worldActors() {
    const actors = new Map(
      list(globalThis.game?.actors).map(
        /** Transform each entry while handle world actors. */ (actor) => [
          actor.uuid ?? actor.id,
          actor,
        ]
      )
    );
    for (const token of globalThis.canvas?.tokens?.placeables ?? []) {
      const actor = token.actor;
      if (actor) actors.set(actor.uuid ?? actor.id, actor);
    }
    return [...actors.values()];
  }

  const activeOwner = /** Handle active owner. */ (actor) =>
    actor.isOwner &&
    (globalThis.game?.user?.isGM
      ? !globalThis.game.users?.activeGM ||
        globalThis.game.users.activeGM.id === globalThis.game.user.id
      : !globalThis.game?.users?.activeGM);

  /** Handle end effect. */
  async function endEffect(actor, id) {
    if (!actor.isOwner) throw new Error("You cannot change this character's effects.");
    await actor.updateEmbeddedDocuments("ActiveEffect", [{ _id: id, disabled: true }]);
  }

  /** Expire source-owned instances on every affected actor when the matching rest or lifecycle event occurs. */
  async function expireEvent(source, event) {
    for (const actor of worldActors()) {
      if (!activeOwner(actor)) continue;
      const updates = [];
      for (const effect of list(actor.effects)) {
        const runtime = effect.flags?.[MODULE],
          native = effect.flags?.netherscrolls;
        if (
          !runtime?.nsRuntimeEffect ||
          effect.disabled ||
          (runtime.lifecycle?.sourceActorId ?? actor.id) !== source.id
        )
          continue;
        const unit =
          native.nativeEffect?.duration?.unit ?? native.effectApplication?.duration?.unit;
        if (
          (unit === "untilShortRest" && ["shortRest", "longRest"].includes(event)) ||
          (unit === "untilLongRest" && event === "longRest")
        )
          updates.push({ _id: effect.id, disabled: true });
      }
      if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
    }
  }

  /** Evaluate turn expiry relative to the source or target boundary stored at activation. */
  async function expireTurns(combat) {
    const currentActorId = combat.combatant?.actor?.id;
    const previous = combat.previous;
    const previousActorId = previous?.combatantId
      ? combat.combatants?.get?.(previous.combatantId)?.actor?.id
      : combat.turns?.[previous?.turn]?.actor?.id;
    if (!currentActorId && !previousActorId) return;
    if (!initialized) initializeEffectTracking();
    if (!effectsByActor.size) return;
    // Foundry can advance again while an embedded update is in flight. Capture the
    // boundary now, then let the next turn see the preceding turn's arming writes.
    const { id, round, turn } = combat;
    const advance = () => applyTurnExpiry(id, round, turn, currentActorId, previousActorId);
    const pending = pendingTurns.get(combat);
    const next = pending ? pending.then(advance, advance) : advance();
    pendingTurns.set(combat, next);
    try {
      await next;
    } finally {
      if (pendingTurns.get(combat) === next) pendingTurns.delete(combat);
    }
  }

  async function applyTurnExpiry(combatId, round, turn, currentActorId, previousActorId) {
    for (const [actor, effects] of trackedEffects("turns")) {
      if (!activeOwner(actor)) continue;
      const updates = [];
      for (const effect of effects) {
        const runtime = effect.flags?.[MODULE],
          native = effect.flags?.netherscrolls;
        const definition = native?.nativeEffect ?? runtime?.nativeActiveBonus;
        const duration = definition?.duration ?? native?.effectApplication?.duration;
        if (!runtime?.nsRuntimeEffect || effect.disabled || duration?.unit !== "untilNextTurn")
          continue;
        const life = runtime.lifecycle;
        if (!life?.sourceActorId || (life.combatId && life.combatId !== combatId)) continue;
        const moved = life.round !== round || life.turn !== turn;
        if (!moved) continue;
        if (duration.expiry === "end") {
          if (life.armed && previousActorId === life.sourceActorId)
            updates.push({ _id: effect.id, disabled: true });
          else if (!life.armed && currentActorId === life.sourceActorId)
            updates.push({ _id: effect.id, [`flags.${MODULE}.lifecycle.armed`]: true });
        } else if (currentActorId === life.sourceActorId)
          updates.push({ _id: effect.id, disabled: true });
      }
      if (!updates.length) continue;
      // The embedded update prepares its parent. Resetting here reinitializes every Item again.
      try {
        await actor.updateEmbeddedDocuments("ActiveEffect", updates);
      } catch (error) {
        report(actor, error);
      }
    }
  }

  // Capture candidates during preparation. Turns and clock ticks skip unrelated inventories.
  function trackEffectExpiry(actor) {
    if (actor.pack || !actor.id) return;
    const timed = [];
    const turns = [];
    const now = Date.now();
    function track(effect, item) {
      const runtime = effect.flags?.[MODULE];
      if (!runtime?.nsRuntimeEffect || effect.disabled || (item && effect.transfer === false))
        return;
      const flags = effect.flags?.netherscrolls;
      const native = flags?.nativeEffect ?? runtime.nativeActiveBonus;
      const unit = (native?.duration ?? flags?.effectApplication?.duration)?.unit;
      if (!item && unit === "untilNextTurn" && runtime.lifecycle) turns.push(effect);
      if (!native?.stat || native.active === false || !NS.eligible(flags?.effectApplication, item))
        return;
      const expiresAt = native.expiresAt;
      const duration = item ? null : effect.duration;
      const startedAt = runtime.lifecycle?.startedAt;
      if (
        !expiresAt &&
        !(duration?.remaining != null && duration.type !== "none") &&
        !(startedAt != null && duration?.seconds != null)
      )
        return;
      timed.push({
        effect,
        item,
        expiresAt,
        startedAt,
        expired: isNativeEffectExpired(expiresAt, duration, startedAt, now),
      });
    }
    for (const effect of list(actor.effects)) track(effect, null);
    for (const item of list(actor.items))
      for (const effect of list(item.effects)) track(effect, item);
    if (timed.length || turns.length) effectsByActor.set(actor, { timed, turns });
    else effectsByActor.delete(actor);
  }

  function initializeEffectTracking() {
    for (const actor of worldActors()) {
      if (!effectsByActor.has(actor)) trackEffectExpiry(actor);
    }
    initialized = true;
  }

  function* trackedEffects(kind) {
    if (!effectsByActor.size) return;
    const world = globalThis.game?.actors;
    const live = world?.get ? null : new Set(worldActors());
    for (const actor of [...effectsByActor.keys()]) {
      const present = live ? live.has(actor) : (
        world.get(actor.id) === actor ||
        (actor.isToken && globalThis.canvas?.scene?.tokens?.get(actor.token?.id)?.actor === actor)
      );
      if (!present) {
        effectsByActor.delete(actor);
        continue;
      }
      const effects = effectsByActor.get(actor)?.[kind];
      if (effects?.length) yield [actor, effects];
    }
  }

  function refreshActors() {
    const now = Date.now();
    for (const [actor, timed] of trackedEffects("timed")) {
      try {
        let changed = false;
        for (const entry of timed) {
          const duration = entry.item ? null : entry.effect.duration;
          const expired = isNativeEffectExpired(entry.expiresAt, duration, entry.startedAt, now);
          if (entry.expired === expired) continue;
          entry.expired = expired;
          changed = true;
        }
        if (!changed) continue;
        actor.reset();
        if (actor.sheet?.rendered) actor.sheet.render(false);
      } catch (error) {
        report(actor, error);
      }
    }
  }

  return {
    activeOwner,
    endEffect,
    expireEvent,
    expireTurns,
    initializeEffectTracking,
    refreshActors,
    trackEffectExpiry,
  };
}

export { createFoundryEffectLifecycle };
