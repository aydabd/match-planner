import type { RecoveryOpenResult } from "../../shared/recoveryStorage.js";
import { MAX_HANDBALL_HISTORY_CHARACTERS } from "./handballStatistics.js";
import type { createHandballHistoryFlow } from "./historyFlow.js";
import {
	applyHandballAction,
	createHandballSession,
	type HandballSession,
} from "./matchSession.js";
import { getHandballProfile, HF_SYD_U11_2026_27 } from "./policy.js";

export function practiceTime(state: HandballSession, step: 30 | "boundary") {
	if (
		state.phase !== "active-half" ||
		state.clock !== "running" ||
		state.recoveryPending
	)
		return undefined;
	const { periodSeconds } = getHandballProfile(state.profileId);
	if (state.elapsedSeconds >= periodSeconds) return undefined;
	return step === "boundary"
		? periodSeconds
		: Math.min(periodSeconds, state.elapsedSeconds + step);
}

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
				write(value) {
					if (released) return { kind: "released" };
					if (typeof value !== "string" || !value.length)
						return { kind: "invalid" };
					if (value.length > MAX_HANDBALL_HISTORY_CHARACTERS)
						return { kind: "oversized" };
					raw = value;
					return { kind: "written" };
				},
				remove() {
					if (released) return { kind: "released" };
					raw = undefined;
					return { kind: "deleted" };
				},
				async release() {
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
	flow: ReturnType<typeof createHandballHistoryFlow>,
	uuid: () => string,
) {
	const teamId = flow.createTeam();
	if (!teamId) return null;
	const seasonId = flow.createSeason(teamId);
	if (!seasonId) return null;
	const profile = HF_SYD_U11_2026_27;
	const scope = { teamId, seasonId, profileId: profile.id };
	if (flow.edit({ kind: "create-profile", scope }) !== "written") return null;
	const roster = Array.from({ length: profile.onCourt + 1 }, (_, i) => i + 1);
	for (const example of [1, 2, 3]) {
		let session = createHandballSession(
			roster,
			roster.slice(0, profile.onCourt),
			1,
			profile.id,
		);
		for (let half = 1; half <= profile.periods; half++) {
			session = applyHandballAction(session, {
				type: "start-half",
				elapsedSeconds: 0,
			});
			if (half === 1) {
				session = applyHandballAction(session, {
					type: "set-lineup",
					elapsedSeconds: 30,
					lineup: [...session.lineup.slice(0, -1), profile.onCourt + 1],
					goalkeeper: 1,
					observation: {
						possession: example === 2 ? "opponent" : "own",
						replacedPlayerExited: true,
						officialException: false,
					},
				});
				const due = profile.educationTimeoutDueSeconds[0];
				if (due !== undefined) {
					session = applyHandballAction(session, {
						type: "stop-clock",
						reason: "education",
						elapsedSeconds: due,
					});
					session = applyHandballAction(session, {
						type: "resume-clock",
						elapsedSeconds: due,
					});
				}
				if (example === 3) {
					session = applyHandballAction(session, {
						type: "abandon",
						elapsedSeconds: session.elapsedSeconds,
					});
					break;
				}
			}
			session = applyHandballAction(session, {
				type: "end-half",
				elapsedSeconds: profile.periodSeconds,
			});
		}
		if (
			flow.save(
				scope,
				session,
				{ version: 2, matchId: uuid() },
				`2026-09-0${example}`,
				example === 3 ? "incomplete" : "observed",
			) !== "written"
		)
			return null;
	}
	return scope;
}
