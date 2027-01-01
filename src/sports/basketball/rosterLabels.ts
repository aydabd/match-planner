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
	if (labels.some((name) => name.length < 1 || name.length > 40))
		return undefined;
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
	if (names.length >= limit || name.length < 1 || name.length > 40)
		return undefined;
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
		left.members.length === right.members.length &&
		left.members.every((id, index) => id === right.members[index])
	);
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
