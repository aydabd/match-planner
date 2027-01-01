import type { Availability, EligibilityAssessment } from "./matchSession.js";

export const AVAILABILITY_LABELS: Record<Availability, string> = {
	unknown: "Okänd",
	expected: "Inte anlänt",
	available: "Tillgänglig",
	unavailable: "Ej tillgänglig",
};
export const ELIGIBILITY_LABELS: Record<EligibilityAssessment, string> = {
	unknown: "Tillgänglighet ej bedömd vid händelsen",
	conflict: "Avvikelse från registrerad tillgänglighet",
	"confirmed-at-time": "Bekräftad tillgänglighet vid händelsen",
};
export const AVAILABILITY_TEXT = {
	benchGroup: "Tillgänglig bänk",
	waitingGroup: "Inte anlänt, ej tillgänglig eller okänd",
	contextTitle: "Registrerad spelarstatus",
	readyTitle: "Dagens tillgänglighet",
	entry: "Registrera inträde",
	deviationEntry: "Registrera observerad avvikelse",
	prepareLineup: "Börja med dagens tillgänglighet.",
	tooFew: "För få bekräftat tillgängliga spelare för ett startförslag.",
	noEligible:
		"Ingen rekommendation: ingen bekräftat tillgänglig spelare utanför plan.",
	conflictLineup:
		"Ingen rekommendation: avvikande tillgänglighet för spelare på plan.",
	unknownLineup:
		"Ingen rekommendation: bekräfta tillgänglighet för spelare på plan.",
	reducedLineup:
		"Ingen rekommendation: observerad uppställning har färre spelare än matchprofilen.",
	kickoff:
		"Bekräfta faktiskt observerad startuppställning? Detta är inte ett beslut om spelbehörighet.",
	unavailable:
		"Status kunde inte registreras. Kontrollera aktuell officiell tid och spelarstatus.",
	storageFailure: "Status kunde inte sparas. Sparresultatet är inte bekräftat.",
	capacity:
		"Status kunde inte sparas inom lagringsgränsen. Tidigare matchdata är oförändrad.",
	deviation:
		"Spelaren är inte bekräftat tillgänglig. Registrera det faktiskt observerade inträdet ändå? Detta är inte ett godkännande av spelbehörighet.",
	removal:
		"Bekräfta att spelaren har lämnat planen. Ingen ersättare sätts in automatiskt.",
	confirmTime: "Bekräfta aktuell officiell tid",
	bench: "Tillgänglig utanför plan",
	expected: AVAILABILITY_LABELS.expected,
	unavailableTime: AVAILABILITY_LABELS.unavailable,
	unknownTime: "Okänd tillgänglighet",
	nonplaying: "Mätt tid utanför plan",
} as const;
