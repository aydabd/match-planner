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
