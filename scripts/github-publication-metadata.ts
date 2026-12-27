export const SHA = /^[a-f0-9]{40}$/;
export const DIGEST = /^sha256:[a-f0-9]{64}$/;
export const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;

export function exact(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

export function positiveInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function record(value: unknown): Record<string, unknown> {
	if (
		!value ||
		typeof value !== "object" ||
		Object.getPrototypeOf(value) !== Object.prototype
	) {
		throw new Error("Expected a publication metadata object");
	}
	return value as Record<string, unknown>;
}
