import { standardBasketballProfile } from "./policy.js";
import {
	type StandardBasketballSession,
	standardQuarterTicks,
} from "./standardSession.js";

export function standardDuration(ticks: number) {
	const seconds = Math.floor(ticks / 10);
	return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}${ticks % 10 ? `.${ticks % 10}` : ""}`;
}

export function createStandardCoachEstimate(now: () => number) {
	let anchor:
		| (Pick<
				StandardBasketballSession,
				"profileId" | "period" | "clock" | "periodElapsedTicks"
		  > & { at: number })
		| undefined;
	return {
		invalidate() {
			anchor = undefined;
		},
		observe(state: StandardBasketballSession) {
			anchor =
				state.phase === "active" &&
				state.clockObserved &&
				state.clock !== "unknown"
					? {
							profileId: state.profileId,
							period: state.period,
							clock: state.clock,
							periodElapsedTicks: state.periodElapsedTicks,
							at: now(),
						}
					: undefined;
		},
		remaining(state: StandardBasketballSession, needsSync: boolean) {
			if (
				!anchor ||
				needsSync ||
				state.phase !== "active" ||
				!state.clockObserved ||
				state.profileId !== anchor.profileId ||
				state.period !== anchor.period ||
				state.clock !== anchor.clock ||
				state.periodElapsedTicks !== anchor.periodElapsedTicks
			)
				return undefined;
			const elapsed = now() - anchor.at;
			if (!Number.isFinite(elapsed) || elapsed < 0) return undefined;
			const ticks = state.clock === "running" ? Math.floor(elapsed / 100) : 0;
			return Math.max(
				0,
				standardQuarterTicks(state.period, state.profileId) -
					state.periodElapsedTicks -
					ticks,
			);
		},
	};
}

export const standardOpportunityLabels = {
	confirmed: "Bekräftad bytesmöjlighet",
	denied: "Nekad bytesmöjlighet",
	unknown: "Ej bedömd",
} as const;

export function standardMatchView(
	state: StandardBasketballSession,
	needsSync: boolean,
	label: (id: number) => string,
) {
	const senior = standardBasketballProfile(state.profileId);
	const ready = state.phase === "ready";
	const active = state.phase === "active";
	const terminal = state.phase === "complete" || state.phase === "incomplete";
	const max = standardQuarterTicks(ready ? 1 : state.period, state.profileId);
	const remaining = max - state.periodElapsedTicks;
	const interval =
		state.period >= senior.regulationPeriods
			? senior.overtimeIntervalMinutes
			: senior.intervalMinutes[state.period - 1];
	const status = needsSync
		? "Historisk registrering. Bekräfta aktuellt läge innan du fortsätter."
		: ready
			? "Redo"
			: state.phase === "complete"
				? "Matchen är avslutad"
				: state.phase === "incomplete"
					? "Matchen avslutad med ofullständig observation"
					: state.phase === "awaiting-end"
						? "Bekräfta matchslut eller förlängning"
						: state.phase === "interval"
							? `Periodpaus · ${interval} min`
							: !state.clockObserved || state.clock === "unknown"
								? "Ej observerad officiell klocka"
								: state.clock === "running"
									? "Officiell klocka observerad: går"
									: "Officiell klocka observerad: stoppad";
	const events = state.substitutions.map(
		(event) =>
			`Period ${event.period} · ${event.at === null ? "Okänd tid" : standardDuration(event.at)} · ${event.outgoing.map(label).join(", ")} ut, ${event.incoming.map(label).join(", ")} in · ${standardOpportunityLabels[event.opportunity]}`,
	);
	const measured = state.players.map((player) => ({
		id: player.id,
		played: standardDuration(player.playedTicks),
		rest: standardDuration(state.measuredTicks - player.playedTicks),
	}));
	return {
		status,
		max,
		remaining,
		terminal,
		active,
		ready,
		period:
			state.period > senior.regulationPeriods
				? `Förlängning ${state.period - senior.regulationPeriods}`
				: `${state.period} / ${senior.regulationPeriods}`,
		elapsed: standardDuration(state.measuredTicks),
		canEdit: !needsSync && (ready || active || state.phase === "interval"),
		canStart: !needsSync && (ready || state.phase === "interval"),
		canEnd:
			!needsSync && active && remaining === 0 && state.clock === "stopped",
		canDecideEnd: !needsSync && state.phase === "awaiting-end",
		events,
		measured,
		quality:
			state.participationQuality === "partial"
				? "Ofullständig mätning"
				: "Registrerad mätning",
		unmeasured: standardDuration(state.unmeasuredTicks),
		corrections: state.clockCorrections.length,
		gaps: state.recoveryGaps.length,
		matched: state.substitutions.filter(
			(event) => event.opportunity === "confirmed",
		).length,
		denied: state.substitutions.filter(
			(event) => event.opportunity === "denied",
		).length,
		unknown: state.substitutions.filter(
			(event) => event.opportunity === "unknown",
		).length,
	};
}
