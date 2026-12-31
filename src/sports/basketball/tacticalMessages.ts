import { schematicSpots } from "./schematicPlan.js";
import type { TacticalHistory } from "./tacticalHistory.js";

type Revision = TacticalHistory["revisions"][number];
const phaseLabels: Readonly<Record<Revision["phase"], string>> = Object.freeze({
	ready: "Före start",
	"active-period": "Under period",
	"period-pause": "Periodpaus",
});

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
		"Placeringarna gäller bara denna session, har ingen planhistorik och återställs inte från en sparad match.",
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
	revision(revision: Revision): string {
		const placements = (items: Revision["before"]) =>
			items.length === 0
				? "Inga placeringar"
				: items
						.map(
							({ player, spot }) =>
								`Spelare ${player}: ${schematicSpots[spot]}`,
						)
						.join("; ");
		const elapsed = `${Math.floor(revision.elapsedSeconds / 60)}:${String(revision.elapsedSeconds % 60).padStart(2, "0")}`;
		const reversal =
			revision.reversal === undefined
				? ""
				: ` · Återför ändring ${revision.reversal}`;
		return `Ändring ${revision.sequence} · ${phaseLabels[revision.phase]} (${revision.period}, registrerad tid ${elapsed})${reversal} · Före: ${placements(revision.before)} · Efter: ${placements(revision.after)}`;
	},
});
