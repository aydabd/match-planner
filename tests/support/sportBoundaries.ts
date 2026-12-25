import { posix } from "node:path";
import { parseSync } from "vite";

const codeFile = /\.[cm]?[jt]sx?$/;

function owner(path: string): string {
	if (path.startsWith("src/shared/")) return "shared";
	// All existing non-vertical code is football until explicitly extracted.
	return `sport:${/^src\/sports\/([^/]+)\//.exec(path)?.[1] ?? "football"}`;
}

type Node = Record<string, unknown>;

function record(value: unknown): Node | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Node)
		: undefined;
}

function walk(
	value: unknown,
	visit: (node: Node, parent?: Node) => void,
	parent?: Node,
): void {
	if (Array.isArray(value)) {
		for (const item of value) walk(item, visit, parent);
		return;
	}
	const node = record(value);
	if (!node) return;
	if (typeof node.type === "string") visit(node, parent);
	for (const child of Object.values(node)) walk(child, visit, node);
}

function moduleTarget(
	from: string,
	value: string,
	paths: ReadonlySet<string>,
): string | undefined {
	if (!/^\.\.?\//.test(value)) return undefined;
	const path = posix.normalize(posix.join(posix.dirname(from), value));
	if (!path.startsWith("src/")) return undefined;
	const candidates = [
		path,
		...(path.endsWith(".js")
			? [path.replace(/\.js$/, ".ts"), path.replace(/\.js$/, ".tsx")]
			: []),
	].filter((candidate) => paths.has(candidate));
	return candidates.length === 1 ? candidates[0] : undefined;
}

/** All modules are checked (not just reachable build output). If every edge
 * stays in its owner or goes to neutral code, no transitive path can enter
 * another sport, even when same-owner cycles exist. Not a runtime sandbox. */
export function sportBoundaryViolations(
	files: Record<string, string>,
): string[] {
	const violations: string[] = [];
	const paths = new Set(Object.keys(files));
	for (const [from, source] of Object.entries(files)) {
		if (!codeFile.test(from)) continue;
		const parsed = parseSync(from, source);
		if (parsed.errors.length) {
			violations.push(`${from}: could not parse source`);
			continue;
		}
		function dependency(sourceNode: unknown): void {
			const literal = record(sourceNode);
			const specifier = literal?.type === "Literal" ? literal.value : undefined;
			const target =
				typeof specifier === "string"
					? moduleTarget(from, specifier, paths)
					: undefined;
			if (!target) {
				violations.push(`${from}: unresolved or non-literal module dependency`);
			} else if (owner(target) !== "shared" && owner(target) !== owner(from)) {
				violations.push(`${from} -> ${target}: forbidden owner dependency`);
			}
		}

		walk(parsed.program, (node, parent) => {
			switch (node.type) {
				case "ImportDeclaration":
				case "ImportExpression":
				case "TSImportType":
				case "ExportAllDeclaration":
					dependency(node.source);
					break;
				case "ExportNamedDeclaration":
					if (node.source) dependency(node.source);
					break;
				case "TSImportEqualsDeclaration":
					violations.push(`${from}: unsupported import equals`);
					break;
				case "Identifier":
					if (node.name === "require")
						violations.push(`${from}: unsupported require`);
					break;
				case "MetaProperty":
					if (
						record(node.meta)?.name === "import" &&
						!(
							parent?.type === "MemberExpression" &&
							parent.computed === false &&
							record(parent.property)?.name === "env"
						)
					) {
						violations.push(`${from}: only import.meta.env is supported`);
					}
					break;
			}
		});
	}
	return violations;
}
