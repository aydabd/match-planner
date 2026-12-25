/** Exact SemVer precedence for published candidates; no dependency or range resolution. */
const VERSION =
	/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC = /^\d+$/;

export function parseVersion(version: unknown) {
	const match = typeof version === "string" ? VERSION.exec(version) : null;
	if (!match || match[0] !== version) throw new Error("Invalid exact SemVer");
	const core = match.slice(1, 4).map(BigInt);
	const pre = match[4]?.split(".") ?? [];
	if (
		pre.some(
			(part) => NUMERIC.test(part) && part.length > 1 && part.startsWith("0"),
		)
	)
		throw new Error("Invalid numeric prerelease");
	return { core, pre };
}

export function exactVersion(version: unknown): version is string {
	try {
		parseVersion(version);
		return true;
	} catch {
		return false;
	}
}

export function stableVersion(version: unknown): boolean {
	return parseVersion(version).pre.length === 0;
}

function order<T extends string | bigint>(a: T, b: T): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

export function compareVersions(a: string, b: string): number {
	const left = parseVersion(a);
	const right = parseVersion(b);
	for (const [i, part] of left.core.entries()) {
		const other = right.core[i];
		if (other === undefined) throw new Error("Invalid SemVer core");
		if (part !== other) return order(part, other);
	}
	if (!left.pre.length || !right.pre.length)
		return order(BigInt(!left.pre.length), BigInt(!right.pre.length));
	for (const [i, part] of left.pre.entries()) {
		const other = right.pre[i];
		if (other === undefined) return 1;
		if (part === other) continue;
		const x = NUMERIC.test(part),
			y = NUMERIC.test(other);
		return x && y
			? order(BigInt(part), BigInt(other))
			: x !== y
				? x
					? -1
					: 1
				: order(part, other);
	}
	return order(BigInt(left.pre.length), BigInt(right.pre.length));
}

export function newest(versions: string[]): string {
	const version = versions.toSorted(
		(a, b) => compareVersions(b, a) || order(b, a),
	)[0];
	if (!version) throw new Error("No eligible published version");
	return version;
}
