/** Opaque record identities are canonical, lowercase UUIDv4 values. */
export function isBasketballIdentity(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length === 36 &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
			value,
		)
	);
}
