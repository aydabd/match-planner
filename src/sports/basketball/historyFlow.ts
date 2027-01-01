import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../shared/recoveryStorage.js";
import type { AvailabilityProjection } from "./easyAvailability.js";
import {
	BasketballHistoryConflict,
	emptyBasketballHistoryEnvelope,
	parseBasketballHistoryEnvelope,
	updateBasketballHistoryEnvelope,
} from "./historyEnvelope.js";
import { isBasketballIdentity } from "./matchIdentity.js";
import { easyBasketballMatchReport } from "./matchReport.js";
import type { BasketballSession } from "./matchSession.js";
import {
	basketballMatchFacts,
	basketballStatistics,
	parseBasketballHistory,
	validateBasketballMatchDate,
} from "./matchStatistics.js";
import type { BasketballSnapshotIdentity } from "./recoverySnapshot.js";

type Command = Parameters<typeof updateBasketballHistoryEnvelope>[1];
type Edit = Exclude<Command, { kind: "append" }> & {
	kind: Exclude<Command["kind"], "append" | "create-team" | "create-season">;
};
type Scope = Parameters<typeof basketballStatistics>[1];
type Archive = ReturnType<typeof parseBasketballHistoryEnvelope>;
type HistoryStatus =
	| "off"
	| "opening"
	| "ready"
	| "invalid"
	| "oversized"
	| "denied"
	| "contended"
	| "unavailable"
	| "released";
type WriteResult =
	ReturnType<RecoveryLease["write"]>["kind"] | "unchanged" | "conflict";

export type BasketballHistorySource =
	| { kind: "legacy"; session: BasketballSession }
	| { kind: "availability"; projection: AvailabilityProjection };

interface HistoryOptions {
	open(): Promise<RecoveryOpenResult>;
	uuid(): string | null;
}

export function createBasketballHistoryFlow(options: HistoryOptions) {
	let lease: RecoveryLease | undefined;
	let raw: string | undefined;
	let archive: Archive | null = null;
	let status: HistoryStatus = "off";
	let generation = 0;
	let opening = false;
	async function close(next: "off" | "unavailable" = "off") {
		const held = lease;
		++generation;
		lease = undefined;
		raw = undefined;
		archive = null;
		opening = false;
		status = next;
		if (held) await held.release();
	}
	async function open() {
		if (lease || opening) return;
		const request = ++generation;
		opening = true;
		status = "opening";
		const result = await options
			.open()
			.catch(() => ({ kind: "unavailable" }) as const);
		if (request !== generation) {
			if (result.kind === "ready") await result.release();
			return;
		}
		opening = false;
		if (result.kind !== "ready") {
			status = result.kind;
			return;
		}
		lease = result;
		const found = lease.read();
		if (found.kind === "empty" || found.kind === "record") {
			try {
				const next =
					found.kind === "empty" ? emptyBasketballHistoryEnvelope() : found.raw;
				archive = parseBasketballHistoryEnvelope(next);
				raw = next;
				status = "ready";
			} catch {
				status = "invalid";
			}
		} else {
			status = found.kind;
			if (found.kind !== "oversized") {
				lease = undefined;
				await result.release();
			}
		}
	}
	function update(command: Command): WriteResult {
		if (!lease || raw === undefined) return "unavailable";
		try {
			const next = updateBasketballHistoryEnvelope(raw, command);
			if (raw === next) return "unchanged";
			const parsed = parseBasketballHistoryEnvelope(next);
			const result = lease.write(next);
			if (result.kind === "written") {
				raw = next;
				archive = parsed;
			} else if (result.kind === "unavailable") void close("unavailable");
			return result.kind;
		} catch (error) {
			return error instanceof BasketballHistoryConflict
				? "conflict"
				: "invalid";
		}
	}
	function createId(command: (identity: string) => Command): string | null {
		if (!lease || raw === undefined) return null;
		try {
			const identity = options.uuid();
			if (!isBasketballIdentity(identity)) return null;
			return update(command(identity)) === "written" ? identity : null;
		} catch {
			return null;
		}
	}
	return {
		open,
		close,
		view: () => ({ status, archive }),
		createTeam: () => createId((teamId) => ({ kind: "create-team", teamId })),
		createSeason: (teamId: string) =>
			createId((seasonId) => ({ kind: "create-season", teamId, seasonId })),
		edit(command: Edit): WriteResult {
			switch (command.kind) {
				case "delete-team":
				case "delete-season":
				case "create-profile":
				case "delete-profile":
				case "delete-match":
					return update(command);
				default:
					return "invalid";
			}
		},
		save(
			scope: Scope,
			source: BasketballHistorySource,
			identity: BasketballSnapshotIdentity,
			playedOn: string,
			coverage: "observed" | "incomplete",
		): WriteResult {
			if (!lease || raw === undefined) return "unavailable";
			try {
				if (source.kind !== "legacy" && source.kind !== "availability")
					return "invalid";
				const session =
					source.kind === "availability"
						? source.projection.session
						: source.session;
				if (
					(coverage !== "observed" && coverage !== "incomplete") ||
					session.phase !== "complete" ||
					session.profileId !== scope.profileId ||
					identity.schemaVersion !== 2 ||
					!isBasketballIdentity(identity.matchId)
				)
					return "invalid";
				const record = basketballMatchFacts(
					session,
					{
						teamId: scope.teamId,
						seasonId: scope.seasonId,
						matchId: identity.matchId,
						playedOn,
					},
					source.kind === "availability" &&
						!easyBasketballMatchReport(source.projection).comparable
						? "incomplete"
						: coverage,
				);
				return update({ kind: "append", scope, record });
			} catch {
				return "invalid";
			}
		},
		statistics(scope: Scope, range: { from: string; to: string }) {
			const profile = archive?.teams
				.find((team) => team.teamId === scope.teamId)
				?.seasons.find((season) => season.seasonId === scope.seasonId)
				?.profiles.find((item) => item.profileId === scope.profileId);
			if (!profile) return null;
			try {
				if (range.from !== "") validateBasketballMatchDate(range.from);
				if (range.to !== "") validateBasketballMatchDate(range.to);
				if (range.from !== "" && range.to !== "" && range.from > range.to)
					return null;
				const records = parseBasketballHistory(profile.history, scope).filter(
					(record) =>
						(range.from === "" || record.playedOn >= range.from) &&
						(range.to === "" || record.playedOn <= range.to),
				);
				return basketballStatistics(records, scope);
			} catch {
				return null;
			}
		},
		deleteAll() {
			if (!lease) return "unavailable";
			const result = lease.remove();
			if (result.kind === "deleted") {
				raw = emptyBasketballHistoryEnvelope();
				archive = parseBasketballHistoryEnvelope(raw);
				status = "ready";
			} else if (result.kind === "unavailable") void close("unavailable");
			return result.kind;
		},
	};
}
