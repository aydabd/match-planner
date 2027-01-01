import { schematicSpots } from "./schematicPlan.js";
import { standardDuration } from "./standardMatchView.js";
import type {
	SeniorTacticalHistory,
	TacticalHistory,
} from "./tacticalHistory.js";

type Revision = TacticalHistory["revisions"][number];
const phaseLabels: Readonly<Record<Revision["phase"], string>> = Object.freeze({
	ready: "Före start",
	"active-period": "Under period",
	"period-pause": "Periodpaus",
});

const placements = (items: Revision["before"]) =>
	items.length === 0
		? "Inga placeringar"
		: items
				.map(({ player, spot }) => `Spelare ${player}: ${schematicSpots[spot]}`)
				.join("; ");

export const tacticalMessages = Object.freeze({
	title: "Planerade ändringar i matchen",
	reverse: "Ångra senaste planändring",
	restart: "Påbörja ny planhistorik",
	complete:
		"Bekräftade planbeslut i denna match. Planen är inte en observation av faktiska positioner.",
	unknownPrefix:
		"Tidigare planbeslut är okända. Endast nya bekräftade planbeslut visas.",
	damaged:
		"Planändringar kunde inte återställas. Registrerad matchtid och uppställning finns kvar. Du kan påbörja ny planhistorik; tidigare planbeslut blir då fortfarande okända.",
	recoveryHeadroom:
		"Lokal sparning är pausad eftersom den skadade planhistoriken inte ryms tillsammans med aktuell matchdata. Tidigare sparad match finns kvar, men nya matchhändelser finns bara i denna session. Påbörja ny planhistorik för att spara aktuell match igen.",
	recoveryConflict:
		"Lokal sparning är pausad för att tidigare skadad planhistorik inte ska kunna bli bekräftad automatiskt. Tidigare sparad match finns kvar, men nya matchhändelser finns bara i denna session. Påbörja ny planhistorik för att spara aktuell match igen.",
	senior:
		"Planerade placeringar är inte observationer av faktiska positioner. Registrerad matchtid visas separat.",
	full: "Planhistoriken är full. Inga nya planändringar kan bekräftas. Matchen kan fortsätta.",
	rejected: "Planändringen kunde inte bekräftas.",
	reversed: "Senaste planändringen har återförts.",
	newSession:
		"En ny trupp eller profil ersätter aktuell match och dess planhistorik. Fortsätta?",
	off: "Placeringar avstängda och rensade. Bekräftad planhistorik finns kvar för matchen.",
	empty: "Inga bekräftade planändringar i den tillgängliga historiken.",
	withCount(coverage: string, count: number) {
		return `${coverage} Antal bekräftade ändringar: ${count}.`;
	},
	seniorRevision(revision: SeniorTacticalHistory["revisions"][number]): string {
		const observed =
			revision.observedElapsedTicks === null
				? "Ej observerad"
				: `registrerad tid ${standardDuration(revision.observedElapsedTicks)}`;
		const reversal =
			revision.reversal === undefined
				? ""
				: ` · Återför ändring ${revision.reversal}`;
		return `Ändring ${revision.sequence} · Period ${revision.period} · ${revision.phase === "ready" ? "Före start" : revision.phase === "interval" ? "Periodpaus" : "Under period"} · ${observed}${reversal} · Före: ${placements(revision.before)} · Efter: ${placements(revision.after)}`;
	},
	revision(revision: Revision): string {
		const elapsed = `${Math.floor(revision.elapsedSeconds / 60)}:${String(revision.elapsedSeconds % 60).padStart(2, "0")}`;
		const reversal =
			revision.reversal === undefined
				? ""
				: ` · Återför ändring ${revision.reversal}`;
		return `Ändring ${revision.sequence} · ${phaseLabels[revision.phase]} (${revision.period}, registrerad tid ${elapsed})${reversal} · Före: ${placements(revision.before)} · Efter: ${placements(revision.after)}`;
	},
});
