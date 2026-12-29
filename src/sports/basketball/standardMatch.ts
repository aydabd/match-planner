import {
	type StandardBasketballProfileId,
	standardBasketballProfile,
} from "./policy.js";
import {
	applyStandardBasketballJournalAction,
	beginStandardBasketballJournal,
	type StandardBasketballRecording,
} from "./standardRecoveryJournal.js";
import type { StandardBasketballAction } from "./standardSession.js";

function controller(initial: StandardBasketballRecording, historical: boolean) {
	let recording = initial;
	let needsSync =
		historical &&
		["active", "interval", "awaiting-end"].includes(recording.session.phase);
	return {
		read: () => recording,
		needsSync: () => needsSync,
		confirmBoundary(period: number, lineupUnchanged: boolean) {
			if (
				!needsSync ||
				lineupUnchanged !== true ||
				(recording.session.phase !== "interval" &&
					recording.session.phase !== "awaiting-end") ||
				period !== recording.session.period
			)
				throw new Error("Unconfirmed standard basketball boundary");
			recording = applyStandardBasketballJournalAction(recording, {
				type: "resynchronize",
				period,
				elapsedTicks: recording.session.periodElapsedTicks,
				clock: "stopped",
				lineup: recording.session.lineup,
			});
			needsSync = false;
		},
		setStartingLineup(lineup: readonly number[]) {
			if (needsSync || recording.session.phase !== "ready")
				throw new Error("Starting lineup locked");
			recording = beginStandardBasketballJournal(
				recording.journal.roster,
				lineup,
				recording.session.profileId,
			);
		},
		dispatch(action: StandardBasketballAction) {
			if (
				needsSync &&
				(action.type !== "resynchronize" ||
					recording.session.phase !== "active") &&
				action.type !== "finish-incomplete"
			)
				throw new Error(
					"Standard basketball recovery requires synchronization",
				);
			recording = applyStandardBasketballJournalAction(recording, action);
			if (
				action.type === "resynchronize" ||
				action.type === "finish-incomplete"
			)
				needsSync = false;
		},
	};
}

export function createStandardMatch(
	roster: readonly number[],
	lineup: readonly number[],
	profileId: StandardBasketballProfileId,
) {
	return controller(
		beginStandardBasketballJournal(roster, lineup, profileId),
		false,
	);
}
export function restoreStandardMatch(
	recording: StandardBasketballRecording,
	profileId: StandardBasketballProfileId = recording.session.profileId,
) {
	if (standardBasketballProfile(profileId).id !== recording.session.profileId)
		throw new Error("Mismatched standard basketball profile");
	return controller(recording, true);
}
export type StandardMatch = ReturnType<typeof createStandardMatch>;
