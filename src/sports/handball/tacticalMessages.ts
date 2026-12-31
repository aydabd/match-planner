import {
	ATTACK_ROLES,
	type AttackPlan,
	isAttackRole,
} from "./attackingPlan.js";
import type { TacticalHistory } from "./tacticalRevisions.js";

export const TACTICAL_TEXT = {
	title: "Planerade anfallsändringar",
	count: "Registrerade planändringar:",
	explanation:
		"Avsiktliga positionsval, inte observerade positioner eller speltid. Officiell tid för planändringarna är okänd.",
	complete: "Historik sedan laget skapades.",
	unknown:
		"Tidigare planändringar är okända. Endast nya registrerade ändringar visas.",
	damaged:
		"Planändringshistoriken kan inte läsas. Matchens registrerade händelser och tid påverkas inte.",
	restart: "Starta ny planhistorik (tidigare ändringar okända)",
	reverse: "Ångra senast registrerade positionsändring",
	reversed: "Positionsändringen återställdes. Korrigeringen registrerades.",
	full: "Planhistoriken är full. Ingen positionsändring registrerades.",
	storageFull:
		"Matchens spargräns är nådd. Ingen ny planändring registrerades.",
	auditCapacityBlocked:
		"Planhistoriken är skadad och spargränsen är nådd. Matchen fortsätter, men tidigare sparade data behålls och nya händelser sparas inte förrän en ny planhistorik startas.",
	rejected: "Positionsändringen kunde inte registreras.",
	noAnchor: "Planhistoriken kan inte längre registreras för denna match.",
	unassigned: "Ej tilldelad",
	revision: (sequence: number, before: string, after: string) =>
		`Ändring ${sequence}: ${before} → ${after}`,
	correction: (sequence: number) => ` · Korrigerar ändring ${sequence}`,
} as const;

export function tacticalReport(
	history: TacticalHistory | undefined,
	label: (id: number) => string,
) {
	const roles = Object.keys(ATTACK_ROLES).filter(isAttackRole);
	const describe = (placements: AttackPlan["placements"]) =>
		roles
			.flatMap((role) => {
				const id = placements[role];
				return id === undefined ? [] : [`${role}: ${label(id)}`];
			})
			.join(", ") || TACTICAL_TEXT.unassigned;
	return {
		count: history === undefined ? "—" : String(history.revisions.length),
		coverage:
			history === undefined
				? TACTICAL_TEXT.damaged
				: history.coverage === "complete"
					? TACTICAL_TEXT.complete
					: TACTICAL_TEXT.unknown,
		revisions: (history?.revisions ?? []).map(
			(item) =>
				TACTICAL_TEXT.revision(
					item.sequence,
					describe(item.before),
					describe(item.after),
				) +
				(item.reversalOf === undefined
					? ""
					: TACTICAL_TEXT.correction(item.reversalOf)),
		),
	};
}
