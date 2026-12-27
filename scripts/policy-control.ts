import { basketballPolicyInventory } from "./basketball-policy-inventory.ts";
import { footballPolicyInventory } from "./football-policy-inventory.ts";
import { handballPolicyInventory } from "./handball-policy-inventory.ts";
import {
	type PolicyInventory,
	validatePolicyInventory,
} from "./policy-inventory.ts";

type PolicyPartitions = Readonly<{
	football: PolicyInventory;
	basketball: PolicyInventory;
	handball: PolicyInventory;
}>;

/** Offline structural validation only; unassessed evidence is not current or compliant by default. */
export function buildPolicyControlReport({
	football,
	basketball,
	handball,
}: PolicyPartitions) {
	return {
		schemaVersion: 1,
		football: {
			inventory: football,
			validation: validatePolicyInventory(football),
		},
		basketball: {
			inventory: basketball,
			validation: validatePolicyInventory(basketball),
		},
		handball: {
			inventory: handball,
			validation: validatePolicyInventory(handball),
		},
		aggregateErrors: validatePolicyInventory({
			documents: [
				...football.documents,
				...basketball.documents,
				...handball.documents,
			],
			assertions: [
				...football.assertions,
				...basketball.assertions,
				...handball.assertions,
			],
		}).errors,
	};
}

if (import.meta.main) {
	if (process.argv.length !== 2) {
		console.error("Usage: node scripts/policy-control.ts");
		process.exitCode = 1;
	} else {
		const report = buildPolicyControlReport({
			football: footballPolicyInventory(),
			basketball: basketballPolicyInventory(),
			handball: handballPolicyInventory(),
		});
		process.stdout.write(`${JSON.stringify(report)}\n`);
		if (
			report.football.validation.errors.length ||
			report.basketball.validation.errors.length ||
			report.handball.validation.errors.length ||
			report.aggregateErrors.length
		) {
			process.exitCode = 1;
		}
	}
}
