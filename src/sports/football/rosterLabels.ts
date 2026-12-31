/** Display labels use the ordered squad, never the current pitch or bench. */
export function rosterLabels(
	players: readonly { id: string; name: string }[],
): ReadonlyMap<string, string> {
	const counts = new Map<string, number>();
	for (const { name } of players) {
		const key = name.normalize("NFC");
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const reserved = new Set(counts.keys());
	const labels = new Map<string, string>();
	for (const [index, { id, name }] of players.entries()) {
		let label = name;
		if ((counts.get(name.normalize("NFC")) ?? 0) > 1) {
			const suffix = ` (${index + 1})`;
			do {
				label += suffix;
			} while (reserved.has(label.normalize("NFC")));
			reserved.add(label.normalize("NFC"));
		}
		labels.set(id, label);
	}
	return labels;
}
