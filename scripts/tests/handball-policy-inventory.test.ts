import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDBALL_PROFILES } from "../../src/sports/handball/policy.ts";
import { HANDBALL_POLICY_SOURCES } from "../../src/sports/handball/policySources.ts";
import { handballPolicyInventory } from "../handball-policy-inventory.ts";
import { validatePolicyInventory } from "../policy-inventory.ts";

test("projects all eight series profiles and their exact sections under distinct scopes", () => {
	const before = JSON.stringify(HANDBALL_PROFILES);
	const inventory = handballPolicyInventory();
	const report = validatePolicyInventory(inventory);
	assert.deepEqual(report.errors, []);
	assert.deepEqual(
		new Set(report.unassessedDocumentIds),
		new Set(
			inventory.documents
				.filter(({ kind }) => kind === "document")
				.map(({ id }) => id),
		),
	);
	const background = HANDBALL_POLICY_SOURCES.attackingBackground;
	assert.equal(report.unassessedAssertions.length, 7);
	assert.deepEqual(
		report.unassessedAssertions[0],
		inventory.assertions.find(({ documentId }) => documentId === background.id),
	);
	assert.equal(report.unassessedAssertions[0]?.kind, "background");
	assert.equal(report.unassessedAssertions[0]?.section, background.section);
	assert.equal(inventory.assertions.length, 87);
	for (const profile of HANDBALL_PROFILES) {
		const claims = inventory.assertions.filter(
			({ subjectId }) => subjectId === profile.id,
		);
		assert.equal(
			claims.length,
			profile.substitutions === "exit-order"
				? 11
				: profile.publicResults
					? 9
					: 10,
		);
		const { district, ageClass, season, court, competition } =
			profile.applicability;
		const scope = `${district} ${ageClass} ${season} ${court} ${competition}`;
		for (const [source, field] of [
			[profile.sources.hfSyd, "series play"],
			[profile.sources.playingRules, "official observations"],
		] as const) {
			const claim = claims.find(({ documentId }) => documentId === source.id);
			assert.ok(claim);
			assert.equal(claim.scope, `${scope} / ${field}`);
			assert.equal(claim.section, source.section);
			assert.equal(claim.checkedAt, source.checked);
			assert.equal(claim.kind, "rule");
		}
		const tbbu = profile.sources.tbbu;
		for (const [field, section] of Object.entries(tbbu.sections)) {
			const claim = claims.find(
				({ documentId, scope: claimScope }) =>
					documentId === tbbu.id && claimScope === `${scope} / ${field}`,
			);
			assert.ok(claim);
			assert.equal(claim.section, section);
			assert.equal(claim.checkedAt, tbbu.checked);
			assert.equal(
				claim.kind,
				field === "participationRecommendation" ? "recommendation" : "rule",
			);
		}
		for (const claim of claims) {
			assert.equal(
				claim.scopeStatus,
				claim.scope.endsWith(" / empty-goal kickoff applicability")
					? "unassessed"
					: "documented",
			);
			assert.equal(claim.evidenceStatus, "section");
			assert.deepEqual(claim.quotations, []);
		}
	}
	assert.equal(JSON.stringify(HANDBALL_PROFILES), before);
	assert.deepEqual(handballPolicyInventory(), inventory);
});

test("preserves age-specific guidance and does not expand rule evidence into app authorization", () => {
	const { assertions } = handballPolicyInventory();
	for (const profile of HANDBALL_PROFILES) {
		const claims = assertions.filter(
			({ subjectId }) => subjectId === profile.id,
		);
		const guidance = claims.find(({ kind }) => kind === "recommendation");
		assert.ok(guidance);
		assert.equal(
			guidance.section,
			profile.applicability.ageClass === "U11"
				? "SHF youth policy p. 3, 2:9"
				: profile.applicability.ageClass === "U15"
					? "SHF youth policy p. 4 (younger youth), 2:9"
					: ["U16", "U17", "U19"].includes(profile.applicability.ageClass)
						? "SHF youth policy p. 4 (older youth), 2:9"
						: "SHF youth policy p. 4, 2:9",
		);
		const result = claims.find(({ scope }) =>
			scope.endsWith(" / publicResults"),
		);
		assert.match(result?.limitation ?? "", /not authorize product publication/);
		const playingRules = claims.find(
			({ documentId }) => documentId === profile.sources.playingRules.id,
		);
		assert.match(playingRules?.limitation ?? "", /[Ii]njury exception/);
	}
});

test("coach guidance sources distinguish applicable recommendations from international research and historical background", () => {
	const inventory = handballPolicyInventory();
	const claims = inventory.assertions.filter(
		({ subjectId }) => subjectId === "handball.coach-guidance",
	);
	assert.deepEqual(
		claims.map(({ documentId, kind }) => [documentId, kind]),
		[
			["handball.shf.youth-policy", "recommendation"],
			["handball.shf.mini-background", "background"],
			["handball.dk.coach-guidance", "recommendation"],
			["handball.no.child-guidance", "recommendation"],
			["handball.bentzen.retention.2021", "background"],
		],
	);
	for (const claim of claims) {
		assert.ok(inventory.documents.find(({ id }) => id === claim.documentId));
		assert.ok(claim.checkedAt);
		assert.ok(claim.limitation);
	}
	assert.deepEqual(validatePolicyInventory(inventory).errors, []);
});

test("separates uncertain empty-goal kickoff applicability from the documented senior playing rules", () => {
	const { assertions } = handballPolicyInventory();
	for (const profile of HANDBALL_PROFILES) {
		const claim = assertions.find(
			({ subjectId, scope }) =>
				subjectId === profile.id &&
				scope.endsWith(" / empty-goal kickoff applicability"),
		);
		if (profile.kickoffGoalkeeper === "required") {
			assert.equal(claim, undefined);
			continue;
		}
		assert.ok(claim);
		assert.equal(claim.documentId, "shf-tbbu-2026-27");
		assert.equal(claim.section, "1:5 b");
		assert.equal(claim.scopeStatus, "unassessed");
		assert.match(
			claim.limitation ?? "",
			/matchstart utan målvakt är ej bedömd/,
		);
	}
});

test("links the local U11 result ban to the current district authority without applying it to older profiles", () => {
	const { documents, assertions } = handballPolicyInventory();
	const local = documents.find(({ id }) => id === "hf-syd-results");
	assert.ok(local);
	assert.equal(
		local.url,
		"https://svenskhandboll.se/hf-syd/tavling/bestammelser/matchprotokoll-och-resultatrapportering-spelad-match",
	);
	assert.equal(local.effectiveSeason, null);
	assert.equal(local.checkedAt, "2026-12-30");
	assert.equal(
		documents.find(({ id }) => id === local.authorityIndexId)?.url,
		"https://svenskhandboll.se/hf-syd/tavling/bestammelser",
	);
	const claims = assertions.filter(({ documentId }) => documentId === local.id);
	assert.deepEqual(
		claims.map(({ subjectId, section, scopeStatus }) => [
			subjectId,
			section,
			scopeStatus,
		]),
		[["handball.hf-syd-u11-2026-27.v1", "Barn U10-U11", "documented"]],
	);
});
