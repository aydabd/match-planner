export function appendRosterName(
	draft: readonly string[],
	name: string,
	maximum: number,
): string[] {
	if (draft.length >= maximum) throw new Error("Roster is full");
	const validated = rosterNames("named", 1, [name]);
	return [...draft, ...validated];
}

export function rosterNames(
	mode: string,
	count: number,
	draft: readonly string[],
): readonly string[] {
	if (mode === "numbered") return [];
	if (
		mode !== "named" ||
		!Number.isInteger(count) ||
		count < 1 ||
		draft.length !== count
	)
		throw new Error("Invalid roster mode or count");
	const names = draft.map((value) => value.trim());
	if (names.some((name) => name.length === 0 || name.length > 40))
		throw new Error("Invalid player name");
	return names;
}

export function playerName(
	id: number,
	names: readonly string[],
): string | undefined {
	if (names.length === 0) return undefined;
	const name = names[id - 1];
	if (name === undefined) throw new Error("Missing player name");
	return name;
}

export function playerLabel(id: number, names: readonly string[]): string {
	const name = playerName(id, names);
	return name === undefined ? `Spelare ${id}` : `Spelare ${id} · ${name}`;
}
