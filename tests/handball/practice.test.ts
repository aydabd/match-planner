import { describe, expect, it } from "vitest";
import { createHandballHistoryFlow } from "../../src/sports/handball/historyFlow.js";
import {
	applyHandballAction,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy.js";
import {
	createPracticeHistory,
	loadPracticeExamples,
	practiceTime,
} from "../../src/sports/handball/practice.js";

const profile = HF_SYD_U11_2026_27;
const roster = Array.from({ length: profile.onCourt + 1 }, (_, i) => i + 1);
const ready = () =>
	createHandballSession(
		roster,
		roster.slice(0, profile.onCourt),
		1,
		profile.id,
	);

describe("fictional handball practice", () => {
	it("advances only an active running half, bounded by the official half length", () => {
		expect(practiceTime(ready(), 30)).toBeUndefined();
		const running = applyHandballAction(ready(), {
			type: "start-half",
			elapsedSeconds: 0,
		});
		expect(practiceTime(running, 30)).toBe(30);
		const stopped = applyHandballAction(running, {
			type: "stop-clock",
			reason: "education",
			elapsedSeconds: 30,
		});
		expect(practiceTime(stopped, 30)).toBeUndefined();
		const near = applyHandballAction(running, {
			type: "advance-clock",
			elapsedSeconds: profile.periodSeconds - 10,
		});
		expect(practiceTime(near, 30)).toBe(profile.periodSeconds);
		expect(practiceTime(running, "boundary")).toBe(profile.periodSeconds);
		const boundary = applyHandballAction(near, {
			type: "advance-clock",
			elapsedSeconds: profile.periodSeconds,
		});
		expect(practiceTime(boundary, 30)).toBeUndefined();
	});
	it("loads real completed and incomplete match facts into independent memory histories", async () => {
		const memory = createPracticeHistory();
		let n = 0;
		const uuid = () =>
			`00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
		const flow = createHandballHistoryFlow({ open: memory.open, uuid });
		await flow.open();
		const scope = loadPracticeExamples(flow, uuid);
		expect(scope).not.toBeNull();
		if (!scope) throw new Error("Missing practice scope");
		const records = flow.records(scope, { from: "", to: "" });
		expect(records).toHaveLength(3);
		expect(records?.map((record) => record.coverage)).toEqual([
			"observed",
			"observed",
			"incomplete",
		]);
		expect(records?.[0]?.facts.measuredSeconds).toBe(
			profile.periodSeconds * profile.periods,
		);
		await flow.close();
		const separate = await createPracticeHistory().open();
		if (separate.kind !== "ready") throw new Error("Missing independent lease");
		expect(separate.read()).toEqual({ kind: "empty" });
		expect(separate.write("example")).toEqual({ kind: "written" });
		expect(separate.read()).toEqual({ kind: "record", raw: "example" });
		expect(separate.remove()).toEqual({ kind: "deleted" });
		expect(separate.read()).toEqual({ kind: "empty" });
		await separate.release();
		expect(separate.read()).toEqual({ kind: "released" });
		expect(separate.write("example")).toEqual({ kind: "released" });
		expect(separate.remove()).toEqual({ kind: "released" });
	});
});
