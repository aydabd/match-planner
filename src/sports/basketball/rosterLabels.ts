import {
	type EasyAvailabilityBaseline,
	type ObservedEligibility,
	readEasyAvailability,
} from "./easyAvailability.js";
import { MAX_EASY_ROSTER_SIZE } from "./matchSession.js";
import { type BasketballProfileId, basketballProfile } from "./policy.js";

const validName = (name: string) => name.length >= 1 && name.length <= 40;

/** Local display labels only; numeric match identities remain unchanged. */
export function rosterLabels(
	mode: string,
	size: number,
	names: readonly string[],
): ReadonlyMap<number, string> | undefined {
	if (!Number.isInteger(size) || size < 1) return undefined;
	if (mode === "numbered") return new Map();
	if (mode !== "named" || names.length !== size) return undefined;
	const labels = names.map((name) => name.trim());
	if (labels.some((name) => !validName(name))) return undefined;
	return new Map(labels.map((label, index) => [index + 1, label]));
}

export function playerLabel(
	labels: ReadonlyMap<number, string>,
	id: number,
): string {
	if (labels.size === 0) return `Spelare ${id}`;
	const name = labels.get(id);
	if (name === undefined) throw new Error("Missing named player");
	return `${name} (${id})`;
}

export function appendRosterName(
	names: readonly string[],
	value: string,
	limit: number,
): readonly string[] | undefined {
	const name = value.trim();
	if (names.length >= limit || !validName(name)) return undefined;
	return [...names, name];
}

export interface RosterDraftRow {
	readonly id: number;
	readonly name: string;
	readonly selected: boolean;
}

interface RosterSelection {
	readonly mode: "numbered" | "named";
	readonly members: readonly number[];
	readonly labels: ReadonlyMap<number, string>;
}

export function projectRosterSelection(
	mode: string,
	rows: readonly RosterDraftRow[],
	minimum: number,
	maximum: number,
): RosterSelection | undefined {
	if (mode !== "numbered" && mode !== "named") return undefined;
	const selected = rows.filter((row) => row.selected);
	const members = selected.map((row) => row.id);
	if (
		members.length < minimum ||
		members.length > maximum ||
		new Set(members).size !== members.length
	)
		return undefined;
	const labels = rosterLabels(
		mode,
		members.length,
		selected.map((row) => row.name),
	);
	return labels ? { mode, members, labels } : undefined;
}

export function sameRosterMembership(
	left: RosterSelection | undefined,
	right: RosterSelection | undefined,
): boolean {
	return (
		left !== undefined &&
		right !== undefined &&
		left.mode === right.mode &&
		sameIds(left.members, right.members)
	);
}

export interface EasyRosterSelection {
	readonly profileId: BasketballProfileId;
	readonly mode: "numbered" | "named";
	readonly selected: readonly number[];
	readonly expectedLater: readonly number[];
	readonly labels: ReadonlyMap<number, string>;
}

export function projectEasyRosterSelection(
	mode: string,
	rows: readonly RosterDraftRow[],
	expectedLater: readonly number[],
	profileId: BasketballProfileId,
): EasyRosterSelection | undefined {
	if (mode !== "numbered" && mode !== "named") return undefined;
	if (
		rows.length > MAX_EASY_ROSTER_SIZE ||
		rows.some((row) => !Number.isSafeInteger(row.id) || row.id <= 0) ||
		new Set(rows.map((row) => row.id)).size !== rows.length ||
		new Set(expectedLater).size !== expectedLater.length
	)
		return undefined;
	const selected = rows.filter((row) => row.selected);
	const expected = rows.filter(
		(row) => !row.selected && expectedLater.includes(row.id),
	);
	const included = [...selected, ...expected];
	if (
		selected.length === 0 ||
		expected.length !== expectedLater.length ||
		included.length < basketballProfile(profileId).onCourt
	)
		return undefined;
	const labels = new Map<number, string>();
	if (mode === "named")
		for (const row of included) {
			const name = row.name.trim();
			if (!validName(name)) return undefined;
			labels.set(row.id, name);
		}
	return {
		mode,
		profileId,
		selected: selected.map((row) => row.id),
		expectedLater: expected.map((row) => row.id),
		labels,
	};
}

function sameIds(left: readonly number[], right: readonly number[]) {
	return (
		left.length === right.length &&
		left.every((id, index) => id === right[index])
	);
}

export function sameEasyRosterMembership(
	left: EasyRosterSelection | undefined,
	right: EasyRosterSelection | undefined,
): boolean {
	return (
		left !== undefined &&
		right !== undefined &&
		left.mode === right.mode &&
		left.profileId === right.profileId &&
		sameIds(left.selected, right.selected) &&
		sameIds(left.expectedLater, right.expectedLater)
	);
}

export function prepareEasyAvailability(
	selection: EasyRosterSelection,
	observed: Readonly<Record<number, ObservedEligibility>>,
): EasyAvailabilityBaseline | undefined {
	const { profileId, selected, expectedLater } = selection;
	const lineup = [...selected, ...expectedLater]
		.filter((id) => observed[id] === "available")
		.slice(0, basketballProfile(profileId).onCourt);
	return readEasyAvailability({
		baseline: {
			kind: "fresh",
			profileId,
			selected,
			expectedLater,
			observed,
			lineup,
		},
		events: [],
	})?.baseline;
}

export const rosterSelectionMessages = Object.freeze({
	title: "Välj dagens spelare",
	selection: (id: number, name: string) =>
		`Välj spelare ${id}${name.trim() ? `: ${name.trim()}` : ""}`,
	count: (selected: number, total: number) =>
		`${selected} av ${total} spelare valda`,
	minimum: (minimum: number) => `Välj minst ${minimum} spelare.`,
	pending: "Bekräfta spelarvalet på Start före matchstart.",
	renumber: "Valda spelare numreras i matchen.",
});
