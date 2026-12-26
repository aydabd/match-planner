/** Offline source inventory only; no claim of current policy or match compliance. */
export interface PolicyDocument {
	readonly id: string;
	readonly lineageId: string;
	readonly kind: "document" | "index" | "document-index";
	readonly publisher: string;
	readonly url: string;
	readonly edition:
		| { readonly kind: "identified"; readonly label: string }
		| { readonly kind: "undated" | "unverified"; readonly label: null };
	readonly publicationDate: string | null;
	readonly effectiveSeason: string | null;
	readonly checkedAt: string | null;
	readonly authorityIndexId: string | null;
}
export interface PolicyAssertion {
	readonly subjectId: string;
	readonly documentId: string;
	readonly kind:
		| "rule"
		| "recommendation"
		| "description"
		| "decision"
		| "background"
		| "unknown";
	readonly scope: string;
	/** Documented source scope, not necessarily applicable to a current local match. */
	readonly scopeStatus: "documented" | "unassessed";
	readonly evidenceStatus: "quoted" | "section" | "unverified" | "background";
	readonly checkedAt: string | null;
	readonly quotations: readonly string[];
	readonly section: string | null;
	readonly limitation: string | null;
}
export interface PolicyInventory {
	readonly documents: readonly PolicyDocument[];
	readonly assertions: readonly PolicyAssertion[];
}
function nonempty(value: string): boolean {
	return value.trim().length > 0;
}
function calendarDate(value: string | null): boolean {
	if (value === null) return true;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return (
		Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
	);
}
// This is an offline shape check, not authorization to fetch a URL.
function sourceUrl(value: string): boolean {
	try {
		const url = new URL(value);
		const raw = value.split("#", 1)[0];
		const authority = value.slice("https://".length).split(/[/?#]/, 1)[0];
		const hasControls = [...value].some((character) => {
			const code = character.charCodeAt(0);
			return code < 32 || code === 127;
		});
		return (
			value.startsWith("https://") &&
			!/\s/.test(value) &&
			!hasControls &&
			!raw?.includes("?") &&
			authority !== undefined &&
			authority.length > 0 &&
			!authority.includes("@") &&
			!url.username &&
			!url.password &&
			!url.search
		);
	} catch {
		return false;
	}
}
/** Validate associations and evidence shape; absence is reported, not interpreted as compliance. */
export function validatePolicyInventory(inventory: PolicyInventory) {
	const errors: string[] = [];
	const unassessedDocumentIds: string[] = [];
	const unassessedAssertions: PolicyAssertion[] = [];
	const documents = new Map<string, PolicyDocument>();
	const urls = new Set<string>();
	for (const document of inventory.documents) {
		const {
			id,
			lineageId,
			publisher,
			url,
			edition,
			publicationDate,
			effectiveSeason,
			checkedAt,
		} = document;
		if (![id, lineageId, publisher].every(nonempty))
			errors.push(`Incomplete document identity: ${id}`);
		if (documents.has(id)) errors.push(`Duplicate document id: ${id}`);
		documents.set(id, document);
		if (!sourceUrl(url)) errors.push(`Invalid source URL: ${id}`);
		if (urls.has(url)) errors.push(`Duplicate source URL: ${id}`);
		urls.add(url);
		if (edition.kind === "identified") {
			if (!nonempty(edition.label)) errors.push(`Missing edition label: ${id}`);
		} else if (edition.label !== null) {
			errors.push(`Unidentified edition has a label: ${id}`);
		}
		if (
			!calendarDate(publicationDate) ||
			!calendarDate(checkedAt) ||
			(effectiveSeason !== null && !nonempty(effectiveSeason))
		)
			errors.push(`Invalid document date or season: ${id}`);
	}
	for (const {
		id,
		kind,
		authorityIndexId,
		publisher,
		edition,
		publicationDate,
		effectiveSeason,
		checkedAt,
	} of inventory.documents) {
		const index =
			authorityIndexId === null ? undefined : documents.get(authorityIndexId);
		const validAuthority =
			kind !== "index" &&
			index !== undefined &&
			index.id !== id &&
			(index.kind === "index" || index.kind === "document-index") &&
			index.publisher === publisher;
		if (authorityIndexId !== null && !validAuthority)
			errors.push(`Invalid authority index reference: ${id}`);
		if (
			kind === "index"
				? checkedAt === null
				: edition.kind !== "identified" ||
					publicationDate === null ||
					effectiveSeason === null ||
					checkedAt === null ||
					!validAuthority ||
					index?.checkedAt === null
		)
			unassessedDocumentIds.push(id);
	}

	const associations = new Set<string>();
	for (const assertion of inventory.assertions) {
		const {
			subjectId,
			documentId,
			kind,
			scope,
			scopeStatus,
			evidenceStatus,
			checkedAt,
			quotations,
			section,
			limitation,
		} = assertion;
		const label = `${subjectId}/${documentId}`;
		const association = JSON.stringify([subjectId, documentId, kind, scope]);
		if (associations.has(association))
			errors.push(`Duplicate assertion: ${label}`);
		associations.add(association);
		if (!nonempty(subjectId) || !nonempty(scope))
			errors.push(`Incomplete assertion scope: ${label}`);
		const source = documents.get(documentId);
		if (!source || source.kind === "index")
			errors.push(`Invalid assertion document: ${label}`);
		if (
			!calendarDate(checkedAt) ||
			!quotations.every(nonempty) ||
			[section, limitation].some((value) => value !== null && !nonempty(value))
		)
			errors.push(`Invalid citation metadata: ${label}`);
		if (
			(evidenceStatus === "quoted" &&
				(quotations.length === 0 || checkedAt === null)) ||
			(evidenceStatus === "section" &&
				(section === null || checkedAt === null || quotations.length !== 0)) ||
			(kind === "background") !== (evidenceStatus === "background")
		)
			errors.push(`Incoherent evidence status: ${label}`);
		if (
			scopeStatus === "unassessed" ||
			evidenceStatus === "unverified" ||
			evidenceStatus === "background" ||
			kind === "unknown"
		)
			unassessedAssertions.push(assertion);
	}
	return { errors, unassessedDocumentIds, unassessedAssertions };
}
