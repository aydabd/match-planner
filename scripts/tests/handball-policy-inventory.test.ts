import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDBALL_PROFILES } from "../../src/sports/handball/policy.ts";
import { HANDBALL_POLICY_SOURCES } from "../../src/sports/handball/policySources.ts";
import { handballPolicyInventory } from "../handball-policy-inventory.ts";
import { validatePolicyInventory } from "../policy-inventory.ts";

test("projects all four series profiles and their exact sections under distinct scopes", () => {
	const before = JSON.stringify(HANDBALL_PROFILES);
	const inventory = handballPolicyInventory();
	const report = validatePolicyInventory(inventory);
	assert.deepEqual(report.errors, []);
	assert.deepEqual(
		new Set(report.unassessedDocumentIds),
		new Set(Object.values(HANDBALL_POLICY_SOURCES).map(({ id }) => id)),
	);
	const background = HANDBALL_POLICY_SOURCES.attackingBackground;
	assert.equal(report.unassessedAssertions.length, 1);
	assert.deepEqual(
		report.unassessedAssertions[0],
		inventory.assertions.find(({ documentId }) => documentId === background.id),
	);
	assert.equal(report.unassessedAssertions[0]?.kind, "background");
	assert.equal(report.unassessedAssertions[0]?.section, background.section);
	assert.equal(inventory.assertions.length, 37);
	for (const profile of HANDBALL_PROFILES) {
		const claims = inventory.assertions.filter(
			({ subjectId }) => subjectId === profile.id,
		);
		assert.equal(claims.length, 9);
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
			assert.equal(claim.scopeStatus, "documented");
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
