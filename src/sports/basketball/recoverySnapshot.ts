import {
	type BasketballCheckpoint,
	readBasketballCheckpoint,
} from "./clockRecovery.js";
import { isBasketballIdentity } from "./matchIdentity.js";
import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
	type SchematicPlan,
} from "./schematicPlan.js";

// One MiB of ASCII JSON (measured in UTF-16 code units before parsing).
export const MAX_BASKETBALL_SNAPSHOT_LENGTH = 1024 * 1024;

interface SnapshotFacts {
	readonly confirmed: true;
	readonly checkpoint: BasketballCheckpoint;
	readonly plan: SchematicPlan;
	readonly rotationEnabled: boolean;
}

export type BasketballSnapshotIdentity =
	| { readonly schemaVersion: 1 }
	| { readonly schemaVersion: 2; readonly matchId: string | null };

type BasketballSnapshot = SnapshotFacts & BasketballSnapshotIdentity;

type SnapshotResult =
	| { readonly kind: "valid"; readonly snapshot: BasketballSnapshot }
	| { readonly kind: "invalid" | "unsupported" };

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function fields(value: Record<string, unknown>, keys: readonly string[]) {
	const own = Object.keys(value);
	return own.length === keys.length && keys.every((key) => own.includes(key));
}

function readPlan(
	value: unknown,
	lineup: readonly number[],
): SchematicPlan | undefined {
	if (!record(value)) return undefined;
	if (value.enabled === false)
		return fields(value, ["enabled"]) ? disabledSchematicPlan : undefined;
	if (
		value.enabled !== true ||
		!fields(value, ["enabled", "lineup", "placements"]) ||
		!Array.isArray(value.lineup) ||
		value.lineup.length !== lineup.length ||
		!Array.isArray(value.placements) ||
		value.placements.length > lineup.length
	)
		return undefined;
	const storedLineup = value.lineup;
	if (lineup.some((id, index) => id !== storedLineup[index])) return undefined;
	const draft: { player: number; spot: string }[] = [];
	for (const item of value.placements) {
		if (
			!record(item) ||
			!fields(item, ["player", "spot"]) ||
			typeof item.player !== "number" ||
			typeof item.spot !== "string"
		) {
			return undefined;
		}
		draft.push({ player: item.player, spot: item.spot });
	}
	const plan = enableSchematicPlan(lineup);
	try {
		return applySchematicDraft(plan, plan, draft);
	} catch {
		return undefined;
	}
}

function readSnapshot(value: unknown): SnapshotResult {
	if (!record(value)) return { kind: "invalid" };
	if (value.schemaVersion !== 1 && value.schemaVersion !== 2) {
		return typeof value.schemaVersion === "number" &&
			Number.isSafeInteger(value.schemaVersion) &&
			value.schemaVersion > 2
			? { kind: "unsupported" }
			: { kind: "invalid" };
	}
	const version = value.schemaVersion;
	if (
		!fields(value, [
			"schemaVersion",
			"confirmed",
			"checkpoint",
			"plan",
			"rotationEnabled",
			...(version === 2 ? ["matchId"] : []),
		]) ||
		value.confirmed !== true ||
		typeof value.rotationEnabled !== "boolean"
	) {
		return { kind: "invalid" };
	}
	const matchId = value.matchId;

	const checkpoint = readBasketballCheckpoint(value.checkpoint);
	if (
		!checkpoint ||
		checkpoint.state.players.some((player, index) => player.id !== index + 1)
	)
		return { kind: "invalid" };
	const plan = readPlan(value.plan, checkpoint.state.lineup);
	if (!plan) return { kind: "invalid" };
	const facts = {
		confirmed: true as const,
		checkpoint,
		plan,
		rotationEnabled: value.rotationEnabled,
	};
	if (version === 1)
		return { kind: "valid", snapshot: { schemaVersion: 1, ...facts } };
	if (matchId !== null && !isBasketballIdentity(matchId))
		return { kind: "invalid" };
	return { kind: "valid", snapshot: { schemaVersion: 2, ...facts, matchId } };
}

/** Serialize only validated, confirmed numeric state. No labels or pending edits. */
export function encodeBasketballSnapshot(value: unknown): string {
	const result = readSnapshot(value);
	if (result.kind !== "valid")
		throw new Error("Invalid basketball recovery snapshot");
	return JSON.stringify(result.snapshot);
}

/** Accept only our canonical encoded drafts; parsing does not restore the clock. */
export function parseBasketballSnapshot(raw: unknown): SnapshotResult {
	if (typeof raw !== "string" || raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		return { kind: "invalid" };
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return { kind: "invalid" };
	}
	const result = readSnapshot(value);
	if (result.kind === "valid" && JSON.stringify(result.snapshot) !== raw)
		return { kind: "invalid" };
	return result;
}
