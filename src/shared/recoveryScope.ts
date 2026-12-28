export interface RecoveryLocation {
	readonly origin: string;
	readonly pathname: string;
	readonly productionOrigin: string;
	/** Explicit canonical directory mount, without a trailing slash (or "/"). */
	readonly mount: string;
	readonly sport: string;
	/** Optional loopback-only entry directory for development of this sport. */
	readonly development?: { readonly origin: string; readonly mount: string };
}

export type RecoveryScope =
	| {
			readonly kind: "production";
			readonly backend: "persistent";
			readonly key: string;
	  }
	| {
			readonly kind: "preview" | "development";
			readonly backend: "session";
			readonly key: string;
	  }
	| { readonly kind: "denied" };

function segment(value: unknown): value is string {
	// Compare the entire match: JavaScript's $ can match before a final newline.
	return (
		typeof value === "string" &&
		/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.exec(value)?.[0] === value
	);
}

function validMount(value: unknown): value is string {
	return (
		typeof value === "string" &&
		(value === "/" ||
			(value.startsWith("/") && value.slice(1).split("/").every(segment)))
	);
}

function directory(mount: string): string {
	return mount === "/" ? "/" : `${mount}/`;
}

function canonicalOrigin(value: unknown): URL | undefined {
	if (typeof value !== "string") return undefined;
	try {
		const url = new URL(value);
		return url.origin === value ? url : undefined;
	} catch {
		return undefined;
	}
}

function developmentLoopback(url: URL): boolean {
	return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

// URL canonicalizes IP literals and lowercases DNS names. This is a syntactic
// restriction on configured origins, not DNS resolution or origin isolation.
function productionLocalHost(url: URL): boolean {
	const host = url.hostname.replace(/\.$/, "");
	return (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host === "[::1]" ||
		/^127\.\d+\.\d+\.\d+$/.test(host) ||
		/^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)
	);
}

type StoragePurpose = "recovery" | "history";

export function resolveRecoveryScope(input: RecoveryLocation): RecoveryScope {
	return resolveScopedRecord(input, "recovery");
}

export function resolveHistoryScope(input: RecoveryLocation): RecoveryScope {
	return resolveScopedRecord(input, "history");
}

/** Resolve one explicitly configured deployment without reading browser state.
 * Persistent means the local browser store; session means the tab's store.
 * A preview key avoids accidental collisions between deployments; it is not
 * a security boundary between same-origin pages.
 */
function resolveScopedRecord(
	input: RecoveryLocation,
	purpose: StoragePurpose,
): RecoveryScope {
	const { mount, sport, origin, pathname } = input;
	const productionOrigin = canonicalOrigin(input.productionOrigin);
	if (
		productionOrigin?.protocol !== "https:" ||
		productionLocalHost(productionOrigin) ||
		!validMount(mount) ||
		!segment(sport) ||
		typeof origin !== "string" ||
		typeof pathname !== "string"
	) {
		return { kind: "denied" };
	}

	if (origin === input.productionOrigin) {
		const root = directory(mount);
		const productionPath = `${root}${sport}/`;
		const key = `matchplanner:${purpose}:v1:${origin}:${mount}:${sport}`;
		if (
			pathname === productionPath ||
			pathname === `${productionPath}index.html`
		) {
			return {
				kind: "production",
				backend: "persistent",
				key: `${key}:production`,
			};
		}

		const prefix = `${root}pulls/`;
		if (!pathname.startsWith(prefix)) return { kind: "denied" };
		const parts = pathname.slice(prefix.length).split("/");
		const [pr, commits, commit, selectedSport, page] = parts;
		const prNumber = Number(pr);
		if (
			parts.length !== 5 ||
			!Number.isSafeInteger(prNumber) ||
			prNumber <= 0 ||
			String(prNumber) !== pr ||
			commits !== "commits" ||
			commit?.length !== 44 ||
			!/^sha-[0-9a-f]{40}$/.test(commit) ||
			selectedSport !== sport ||
			(page !== "" && page !== "index.html")
		) {
			return { kind: "denied" };
		}
		return {
			kind: "preview",
			backend: "session",
			key: `${key}:preview:${pr}:${commit.slice(4)}`,
		};
	}

	const dev = input.development;
	if (!dev || origin !== dev.origin || !validMount(dev.mount)) {
		return { kind: "denied" };
	}
	const devOrigin = canonicalOrigin(dev.origin);
	if (
		!devOrigin ||
		!["http:", "https:"].includes(devOrigin.protocol) ||
		!developmentLoopback(devOrigin)
	) {
		return { kind: "denied" };
	}
	const devPath = directory(dev.mount);
	if (pathname !== devPath && pathname !== `${devPath}index.html`) {
		return { kind: "denied" };
	}
	return {
		kind: "development",
		backend: "session",
		key: `matchplanner:${purpose}:v1:${origin}:${dev.mount}:${sport}:development`,
	};
}
