export const SOURCES = {
	rfGuidelines: {
		publisher: "Riksidrottsförbundet (RF)",
		title: "Riktlinjer för barn- och ungdomsidrott",
		url: "https://www.rf.se/rf-arbetar-med/barn--och-ungdomsidrott/riktlinjer-for-barn--och-ungdomsidrott",
	},
	rfGuidelinesPdf: {
		publisher: "Riksidrottsförbundet (RF)",
		title: "Riktlinjerna i sin helhet (PDF)",
		url: "https://www.rf.se/download/18.407871d3183abb2a6133d5/1665042792026/Riktlinjer%20barn-%20och%20ungdomsidrott.pdf",
	},
	rfGuidelinesShortPdf: {
		publisher: "Riksidrottsförbundet (RF)",
		title: "Riktlinjerna, kortversion (PDF)",
		url: "https://www.rf.se/download/18.3edd02ac19acf5b95a72df32/1764581104844/Riktlinjer_barn_ung_utskrift_2025.pdf",
	},
	rfSelection: {
		publisher: "Riksidrottsförbundet (RF)",
		title: "Selektering och nivåindelning",
		url: "https://www.rf.se/rf-arbetar-med/barn--och-ungdomsidrott/selektering-och-nivaindelning",
	},
	svffYouth: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Barn- och ungdomsfotboll",
		url: "https://aktiva.svenskfotboll.se/spelare/spela/barn-och-ungdom/",
	},
	svffPlayFormats: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Spelformer: speltid och byten",
		url: "https://aktiva.svenskfotboll.se/tranare/spelformer/",
	},
	svffPitchMarkings: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Planstorlekar för barn- och ungdomsfotboll (PDF)",
		url: "https://aktiva.svenskfotboll.se/49175e/globalassets/svff/dokumentdokumentblock/nationella-spelformer/planstorlekar_barn_och_ungdom_2025.pdf",
	},
	svff7v7: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Nationella spelformer: 7 mot 7 (PDF)",
		url: "https://aktiva.svenskfotboll.se/4916ed/globalassets/svff/dokumentdokumentblock/nationella-spelformer/7mot7-2025.pdf",
	},
	svff9v9: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Nationella spelformer: 9 mot 9 (PDF)",
		url: "https://aktiva.svenskfotboll.se/4916ff/globalassets/svff/dokumentdokumentblock/nationella-spelformer/9mot9-2025.pdf",
	},
	svffPlayerDevelopment: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Svensk fotbolls spelarutbildningsplan",
		url: "https://aktiva.svenskfotboll.se/tranare/spelarutbildning/spelarutbildningsplan/",
	},
	svffYouthCompetitionRules: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Tävlingsbestämmelser för barn- och ungdomsfotboll (PDF)",
		url: "https://www.svenskfotboll.se/4aefde/globalassets/svff/dokumentdokumentblock/tavling/tavlingsforeskrifter/tb-barn--och-ungdomsfotboll.pdf",
	},
	svffCompetitionRules: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Tävlingsbestämmelser 2027 (PDF)",
		url: "https://www.svenskfotboll.se/4ad4c2/globalassets/svff/dokumentdokumentblock/tavling/tavlingsforeskrifter/2027/tb-2027-v1-2026-11-27.pdf",
	},
	svffMaterial: {
		publisher: "Svenska Fotbollförbundet (SvFF)",
		title: "Riktlinjer och utbildningsmaterial",
		url: "https://aktiva.svenskfotboll.se/spelare/utbildningsmaterial/utbildningsmaterial/",
	},
	skaneNews: {
		publisher: "Skånes Fotbollförbund (Skånebollen)",
		title: "Uppdaterade spelregler barn- och ungdomsfotboll 2025",
		url: "https://www.skaneboll.se/nyheter/2025/april/uppdaterade-spelregler-barn--unga/",
	},
	skaneRulesPdf: {
		publisher: "Skånes Fotbollförbund (Skånebollen)",
		title: "Information kring spelregler 2025–2026 (PDF)",
		url: "https://www.skaneboll.se/49666a/globalassets/distrikt/skane/dokument/tavling/tavlingsbestammelser/info-kring-spelregler-for-barn--och-ungdomsfotboll-2025-2026.pdf",
	},
	skaneRegulations: {
		publisher: "Skånes Fotbollförbund (Skånebollen)",
		title: "Bestämmelser och föreskrifter",
		url: "https://www.skaneboll.se/tavling/bestammelser/",
	},
} as const;

export type SourceId = keyof typeof SOURCES;

/** Tooling-only evidence metadata. Legacy source URLs and citations remain their own records. */
export function footballSourceDocuments() {
	const rfIndexId = "football.rfGuidelines.web";
	const unverified = {
		kind: "document",
		editionKind: "unverified",
		editionLabel: null,
		checkedAt: null,
		authorityIndexId: null,
		effectiveSeason: null,
	} as const;
	const undated = { ...unverified, editionKind: "undated" } as const;
	const identified = { ...unverified, editionKind: "identified" } as const;
	return {
		rfGuidelines: {
			...undated,
			id: rfIndexId,
			kind: "document-index",
			checkedAt: "2026-12-26",
		},
		rfGuidelinesPdf: { ...unverified, id: "football.rfGuidelinesPdf.legacy" },
		rfGuidelinesShortPdf: {
			...identified,
			id: "football.rfGuidelinesShortPdf.2025",
			editionLabel: "2025",
			checkedAt: "2026-12-26",
			authorityIndexId: rfIndexId,
		},
		rfSelection: { ...unverified, id: "football.rfSelection.web" },
		svffYouth: { ...undated, id: "football.svffYouth.web" },
		svffPlayFormats: { ...undated, id: "football.svffPlayFormats.web" },
		svffPitchMarkings: {
			...identified,
			id: "football.svffPitchMarkings.2025",
			editionLabel: "2025",
			checkedAt: "2026-12-26",
		},
		svff7v7: { ...identified, id: "football.svff7v7.2025" },
		svff9v9: { ...identified, id: "football.svff9v9.2025" },
		svffPlayerDevelopment: {
			...unverified,
			id: "football.svffPlayerDevelopment.web",
		},
		svffYouthCompetitionRules: {
			...identified,
			id: "football.svffYouthCompetitionRules.2018",
		},
		svffCompetitionRules: {
			...identified,
			id: "football.svffCompetitionRules.2027-v1",
			effectiveSeason: "2027",
		},
		svffMaterial: { ...unverified, id: "football.svffMaterial.web" },
		skaneNews: { ...unverified, id: "football.skaneNews.2025" },
		skaneRulesPdf: { ...unverified, id: "football.skaneRulesPdf.2025-2026" },
		skaneRegulations: {
			...undated,
			id: "football.skaneRegulations.web",
			kind: "index",
		},
	} as const satisfies Record<
		SourceId,
		{
			readonly id: string;
			readonly kind: "document" | "document-index" | "index";
			readonly editionKind: "identified" | "undated" | "unverified";
			readonly editionLabel: string | null;
			readonly checkedAt: string | null;
			readonly authorityIndexId: string | null;
			readonly effectiveSeason: string | null;
		}
	>;
}
