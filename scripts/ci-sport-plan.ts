import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { changedPaths } from "./ci-changes.ts";
import { sportImpact } from "./sport-impact.ts";

const SHA = /^[a-f0-9]{40}$/;

function git(repo: string, ...args: string[]): string {
	return execFileSync("git", ["-C", repo, ...args], {
		encoding: "utf8",
		timeout: 30_000,
		maxBuffer: 64 * 1024,
	});
}

export function ciSportPlan(
	repo: string,
	base: string,
	head: string,
	merge: string,
) {
	if (
		!repo ||
		[base, head, merge].some(
			(sha) =>
				SHA.exec(sha)?.[0] !== sha ||
				git(repo, "cat-file", "-t", sha) !== "commit\n",
		) ||
		git(repo, "rev-parse", "HEAD") !== `${merge}\n` ||
		git(repo, "rev-list", "--parents", "-n", "1", merge) !==
			`${merge} ${base} ${head}\n`
	) {
		throw new Error("Expected exact checked-out two-parent merge identity");
	}
	const { common, paths } = changedPaths(repo, base, merge);
	if (common !== base) throw new Error("Unexpected tested merge base");
	const impact = sportImpact(paths);
	return {
		football: impact.football.affected,
		basketball: impact.basketball.affected,
		handball: impact.handball.affected,
	};
}

if (import.meta.main) {
	try {
		const { BASE_SHA, HEAD_SHA, GITHUB_SHA, GITHUB_OUTPUT } = process.env;
		if (!BASE_SHA || !HEAD_SHA || !GITHUB_SHA || !GITHUB_OUTPUT)
			throw new Error("Missing tested merge context");
		const plan = ciSportPlan(process.cwd(), BASE_SHA, HEAD_SHA, GITHUB_SHA);
		appendFileSync(
			GITHUB_OUTPUT,
			`football=${plan.football}\nbasketball=${plan.basketball}\nhandball=${plan.handball}\n`,
			"utf8",
		);
	} catch {
		console.error("Tested merge classification failed.");
		process.exitCode = 1;
	}
}
