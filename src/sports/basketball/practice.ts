import type { RecoveryOpenResult } from "../../shared/recoveryStorage.js";
import { MAX_BASKETBALL_HISTORY_CHARACTERS } from "./historyEnvelope.js";
import type { createBasketballHistoryFlow } from "./historyFlow.js";
import {
	applyBasketballAction,
	type BasketballSession,
	createBasketballSession,
} from "./matchSession.js";
import { basketballProfile, EASY_BASKET_ORANGE_U11 } from "./policy.js";
import type { previewLeadSeconds } from "./rotationSuggestion.js";

export const PRACTICE_EXAMPLE_PROFILE = EASY_BASKET_ORANGE_U11;

export function createPracticeClock(
	leadSeconds: typeof previewLeadSeconds,
	monotonicNow: () => number,
) {
	function secondsUntilRotationCheckpoint(state: BasketballSession) {
		if (state.phase !== "active-period" || !state.clockRunning)
			return undefined;
		const profile = basketballProfile(state.profileId);
		if (state.period === profile.periods) return undefined;
		const seconds =
			state.period * profile.periodSeconds - state.elapsedSeconds - leadSeconds;
		return seconds > 0 ? seconds : undefined;
	}
	let offset = 0;
	return {
		now: () => monotonicNow() + offset,
		secondsUntilRotationCheckpoint,
		advance(session: BasketballSession, step: 30 | "boundary" | "rotation") {
			if (session.phase !== "active-period" || !session.clockRunning)
				return false;
			const remaining =
				session.period * basketballProfile(session.profileId).periodSeconds -
				session.elapsedSeconds;
			if (remaining <= 0) return false;
			const seconds =
				step === "rotation"
					? secondsUntilRotationCheckpoint(session)
					: step === "boundary"
						? remaining
						: step;
			if (seconds === undefined) return false;
			offset += Math.min(remaining, seconds) * 1000;
			return true;
		},
	};
}

// Per-practice memory, never a browser storage adapter.
export function createPracticeHistory() {
	let raw: string | undefined;
	let held = false;
	return {
		async open(): Promise<RecoveryOpenResult> {
			if (held) return { kind: "contended" };
			held = true;
			let released = false;
			return {
				kind: "ready",
				key: "practice",
				read: () =>
					released
						? { kind: "released" }
						: raw === undefined
							? { kind: "empty" }
							: { kind: "record", raw },
				write: (value) => {
					if (released) return { kind: "released" };
					if (typeof value !== "string" || value.length === 0)
						return { kind: "invalid" };
					if (value.length > MAX_BASKETBALL_HISTORY_CHARACTERS)
						return { kind: "oversized" };
					raw = value;
					return { kind: "written" };
				},
				remove: () => {
					if (released) return { kind: "released" };
					raw = undefined;
					return { kind: "deleted" };
				},
				release: async () => {
					if (!released) {
						released = true;
						held = false;
					}
					return { kind: "released" };
				},
			};
		},
	};
}

export function loadPracticeExamples(
	flow: ReturnType<typeof createBasketballHistoryFlow>,
) {
	const teamId = flow.createTeam();
	if (!teamId) return null;
	const seasonId = flow.createSeason(teamId);
	if (!seasonId) return null;
	const profile = PRACTICE_EXAMPLE_PROFILE;
	const scope = { teamId, seasonId, profileId: profile.id };
	if (flow.edit({ kind: "create-profile", scope }) !== "written") return null;
	// Each fixture records actual session operations, not invented totals.
	for (const example of [1, 2, 3]) {
		const roster = [1, 2, 3, 4, 5, 6, 7, 8];
		let session = createBasketballSession(roster, [1, 2, 3, 4], profile.id);
		for (let period = 1; period <= profile.periods; period++) {
			session = applyBasketballAction(session, { type: "start-period" });
			if (example === 2 && period === 1) {
				session = applyBasketballAction(session, {
					type: "advance-clock",
					elapsedSeconds: 30,
				});
				session = applyBasketballAction(session, {
					type: "set-lineup",
					lineup: [1, 2, 3, 5],
				});
			}
			session = applyBasketballAction(session, {
				type: "advance-clock",
				elapsedSeconds: period * profile.periodSeconds,
			});
			session = applyBasketballAction(session, { type: "end-period" });
			if (example === 1 && period < profile.periods)
				session = applyBasketballAction(session, {
					type: "set-lineup",
					lineup: period % 2 === 1 ? [5, 6, 7, 8] : [1, 2, 3, 4],
				});
		}
		const matchId = crypto.randomUUID();
		if (
			flow.save(
				scope,
				{ kind: "legacy", session },
				{ schemaVersion: 2, matchId },
				`2026-09-0${example}`,
				example === 3 ? "incomplete" : "observed",
			) !== "written"
		)
			return null;
	}
	return scope;
}
