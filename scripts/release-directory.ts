import {
	type ReleaseRepository,
	requireIdleReleaseState,
} from "./release-state.ts";
import {
	savedReleaseSportIdentity,
	verifySavedReleaseSite,
} from "./saved-release-site.ts";

const sports = [
	["football", "Fotboll"],
	["basketball", "Basket"],
	["handball", "Handboll"],
] as const;

/** Generate a static directory from the exact verified, idle saved site. The
 * caller must establish the approved snapshot and deployment provenance.
 * Directory bytes are outside sport digests: a future publisher must verify
 * the exact generated file independently. No files are written here. */
export function renderVerifiedSportDirectory(
	siteRoot: string,
	rawMarker: Uint8Array,
	expectedRepository: ReleaseRepository,
): string {
	const state = verifySavedReleaseSite(siteRoot, rawMarker, expectedRepository);
	requireIdleReleaseState(state);
	const slug = state.repository.fullName.split("/")[1];
	if (!slug) throw new Error("Missing saved release repository slug");
	const links = sports.flatMap(([sport, label]) => {
		const release = state.sports[sport];
		if (release === null) return [];
		const { basePath, version } = savedReleaseSportIdentity(
			sport,
			release,
			slug,
		);
		// The saved-site verifier checks safe base-path segments and exact stable
		// numeric versions. Neither grammar permits HTML metacharacters.
		return [
			`<li><a href="${basePath}">${label} <small>Version ${version}</small></a></li>`,
		];
	});
	return `<!doctype html>
<html lang="sv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>MatchPlanner – Välj sport</title>
<style>
body{font-family:system-ui,sans-serif;line-height:1.5;color:#18242e;background:#fff;margin:0;padding:1rem}
main{max-width:36rem;margin:auto}
ul{padding-inline-start:1.5rem;display:grid;gap:.75rem}
a{display:block;box-sizing:border-box;min-height:44px;padding:.75rem;border:2px solid #536372;border-radius:.5rem;color:#123d62;overflow-wrap:anywhere}
a:focus-visible{outline:3px solid #18242e;outline-offset:3px}
small{display:block;color:#18242e}
</style>
</head>
<body>
<main>
<h1>MatchPlanner</h1>
<p>Välj sport</p>
<ul>
${links.join("\n")}
</ul>
</main>
</body>
</html>
`;
}
