import type { FormatConfig } from "./types.js";

/** Total number of outfield players on the pitch at once for a format. */
export function outfieldCount(format: FormatConfig): number {
	return format.zones.reduce((sum, z) => sum + z.count, 0);
}
