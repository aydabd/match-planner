import { LIMITS } from "../../core/limits.js";

/** Future backend scope. These are opaque random IDs, not legacy name hashes. */
export interface TeamScope {
	readonly tenantId: string;
	readonly teamId: string;
}

export interface ScopedPlayerRef extends TeamScope {
	readonly playerId: string;
}

/** Legacy matching is local only. A roster slot is specific to one match. */
export interface LocalPlayerSlot {
	readonly matchId: string;
	readonly slotId: string;
}

interface Binding {
	readonly slot: LocalPlayerSlot;
	readonly player: ScopedPlayerRef;
}

export interface PlayerMapping {
	readonly scope: TeamScope;
	readonly bindings: readonly Binding[];
}

/** Canonical RFC 9562 UUIDv4 syntax. No normalization or name-derived UUIDv5. */
export function isOpaqueId(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
			value,
		)
	);
}

function checkedScope(scope: TeamScope): TeamScope {
	if (!isOpaqueId(scope.tenantId) || !isOpaqueId(scope.teamId))
		throw new Error("Invalid scope");
	return Object.freeze({ tenantId: scope.tenantId, teamId: scope.teamId });
}

/** No fallback to a predictable ID if secure randomness is unavailable. */
export function createPlayerRef(scope: TeamScope): ScopedPlayerRef {
	return Object.freeze({
		...checkedScope(scope),
		playerId: crypto.randomUUID(),
	});
}

export function emptyPlayerMapping(scope: TeamScope): PlayerMapping {
	return Object.freeze({
		scope: checkedScope(scope),
		bindings: Object.freeze([]),
	});
}

function checkedSlot(slot: LocalPlayerSlot): LocalPlayerSlot {
	for (const value of [slot.matchId, slot.slotId]) {
		if (
			typeof value !== "string" ||
			value.length > LIMITS.localIdentityKeyLength ||
			!/^[A-Za-z0-9._:-]+$/.test(value)
		)
			throw new Error("Invalid local slot");
	}
	return Object.freeze({ matchId: slot.matchId, slotId: slot.slotId });
}

function sameScope(a: TeamScope, b: TeamScope): boolean {
	return a.teamId === b.teamId && a.tenantId === b.tenantId;
}

export function resolvePlayer(
	mapping: PlayerMapping,
	slot: LocalPlayerSlot,
): ScopedPlayerRef | undefined {
	const key = checkedSlot(slot);
	return mapping.bindings.find(
		(binding) =>
			binding.slot.matchId === key.matchId &&
			binding.slot.slotId === key.slotId,
	)?.player;
}

/** Associate only an explicitly chosen identity. A name or an ambiguous
 * match cannot create an association; a player cannot occupy two slots in one match. */
export function bindPlayer(
	mapping: PlayerMapping,
	slot: LocalPlayerSlot,
	player: ScopedPlayerRef,
): PlayerMapping {
	const key = checkedSlot(slot);
	const scope = checkedScope(player);
	if (!sameScope(mapping.scope, scope)) throw new Error("Player outside scope");
	if (!isOpaqueId(player.playerId)) throw new Error("Invalid player identity");
	const previous = resolvePlayer(mapping, key);
	if (previous?.playerId === player.playerId) return mapping;
	if (
		previous ||
		mapping.bindings.some(
			(binding) =>
				binding.slot.matchId === key.matchId &&
				binding.player.playerId === player.playerId,
		)
	)
		throw new Error("conflicting local player association");
	const ref = Object.freeze({ ...scope, playerId: player.playerId });
	const entry = Object.freeze({ slot: key, player: ref });
	return Object.freeze({
		scope: mapping.scope,
		bindings: Object.freeze([...mapping.bindings, entry]),
	});
}
