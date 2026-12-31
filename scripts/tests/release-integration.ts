import { readFileSync } from "node:fs";
import {
	type ReleasePublicationExpectation,
	validatePreTagReleasePublication,
} from "../release-publication.ts";
import {
	confirmDeployedRelease,
	planReleaseStage,
	type ReleaseRecord,
	type ReleaseRepository,
	type ReleaseState,
	requireIdleReleaseState,
	serializeReleaseState,
} from "../release-state.ts";
import {
	planSavedReleaseRecovery,
	verifySavedReleaseSite,
} from "../saved-release-site.ts";

// Test-only bridge for the existing Python ZIP and filesystem integration tests.
// The fixed operations call the real TypeScript contracts; no artifact code runs.
type Saved = {
	site: string;
	marker: string;
	repository: ReleaseRepository;
};
type Request =
	| (Saved & {
			operation: "prior";
			expected: ReleasePublicationExpectation;
			run: unknown;
			jobs: unknown;
			artifacts: unknown;
			tagAbsence: unknown;
			versionBlob: string;
			receipt: unknown;
	  })
	| {
			operation: "stage";
			site: string;
			repository: ReleaseRepository;
			prior: ReleaseState;
			selected: ReleaseRecord;
	  }
	| (Saved & {
			operation: "recover" | "confirm";
			selected: ReleaseRecord;
	  });

function execute(request: Request) {
	switch (request.operation) {
		case "prior": {
			const state = verifySavedReleaseSite(
				request.site,
				readFileSync(request.marker),
				request.repository,
			);
			requireIdleReleaseState(state);
			const selected = validatePreTagReleasePublication(
				request.expected,
				request.run,
				request.jobs,
				request.artifacts,
				request.tagAbsence,
				Buffer.from(request.versionBlob),
				request.receipt,
			);
			return { state, selected };
		}
		case "stage": {
			const plan = planReleaseStage(
				request.prior,
				"football",
				request.selected,
			);
			if (plan.kind === "noop") return plan;
			const marker = serializeReleaseState(plan.state);
			verifySavedReleaseSite(
				request.site,
				Buffer.from(marker),
				request.repository,
			);
			return { kind: plan.kind, marker };
		}
		case "recover":
			return planSavedReleaseRecovery(
				request.site,
				readFileSync(request.marker),
				request.repository,
				"football",
				request.selected,
			);
		case "confirm":
			return serializeReleaseState(
				confirmDeployedRelease(
					verifySavedReleaseSite(
						request.site,
						readFileSync(request.marker),
						request.repository,
					),
					"football",
					request.selected,
				),
			);
	}
}

try {
	const request = JSON.parse(readFileSync(0, "utf8")) as Request;
	process.stdout.write(JSON.stringify(execute(request)));
} catch (error) {
	console.error(
		error instanceof Error ? error.message : "Integration fixture failed",
	);
	process.exitCode = 1;
}
