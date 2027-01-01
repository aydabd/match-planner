import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../shared/recoveryStorage.js";
import { finalizeHandballMatch } from "./handballStatistics.js";
import {
	emptyHandballHistoryEnvelope,
	HandballHistoryConflict,
	parseHandballHistoryEnvelope,
	selectHandballHistory,
	updateHandballHistoryEnvelope,
} from "./historyEnvelope.js";
import type { HandballMatchIdentity } from "./matchIdentity.js";
import { isHandballIdentity } from "./matchIdentity.js";
import type { HandballSession } from "./matchSession.js";

type Command = Parameters<typeof updateHandballHistoryEnvelope>[1];
type Edit = Exclude<Command, { kind: "append" }> & {
	kind: Exclude<Command["kind"], "append" | "create-team" | "create-season">;
};
type Scope = Parameters<typeof selectHandballHistory>[1];
type Archive = ReturnType<typeof parseHandballHistoryEnvelope>;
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

interface HistoryOptions {
	open(): Promise<RecoveryOpenResult>;
	uuid(): string | null;
}

export function createHandballHistoryFlow(options: HistoryOptions) {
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
					found.kind === "empty" ? emptyHandballHistoryEnvelope() : found.raw;
				archive = parseHandballHistoryEnvelope(next);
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
			const next = updateHandballHistoryEnvelope(raw, command);
			if (raw === next) return "unchanged";
			const parsed = parseHandballHistoryEnvelope(next);
			const result = lease.write(next);
			if (result.kind === "written") {
				raw = next;
				archive = parsed;
			} else if (result.kind === "unavailable") void close("unavailable");
			return result.kind;
		} catch (error) {
			return error instanceof HandballHistoryConflict ? "conflict" : "invalid";
		}
	}
	function createId(command: (identity: string) => Command): string | null {
		if (!lease || raw === undefined) return null;
		try {
			const identity = options.uuid();
			if (!isHandballIdentity(identity)) return null;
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
			session: HandballSession,
			identity: HandballMatchIdentity,
			playedOn: string,
			coverage: "observed" | "incomplete",
		): WriteResult {
			if (!lease || raw === undefined) return "unavailable";
			if (
				(session.phase !== "complete" && session.phase !== "incomplete") ||
				session.profileId !== scope.profileId ||
				identity.version !== 2 ||
				!isHandballIdentity(identity.matchId)
			)
				return "invalid";
			try {
				const facts = finalizeHandballMatch(session, scope, identity.matchId);
				return update({
					kind: "append",
					scope,
					record: { playedOn, coverage, facts },
				});
			} catch {
				return "invalid";
			}
		},
		records(scope: Scope, range: { from: string; to: string }) {
			if (raw === undefined) return null;
			try {
				return selectHandballHistory(raw, scope, range);
			} catch {
				return null;
			}
		},
		deleteAll() {
			if (!lease) return "unavailable";
			const result = lease.remove();
			if (result.kind === "deleted") {
				raw = emptyHandballHistoryEnvelope();
				archive = parseHandballHistoryEnvelope(raw);
				status = "ready";
			} else if (result.kind === "unavailable") void close("unavailable");
			return result.kind;
		},
	};
}
