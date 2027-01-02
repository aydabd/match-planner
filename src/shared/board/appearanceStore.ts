import type { AppearanceStore } from "./appearance.js";

/** The part of a browser window that remembers the choice. */
export interface AppearanceBrowser {
	readonly localStorage: Pick<Storage, "getItem" | "setItem">;
}

/**
 * Remember only the colour choice on the device, under a key owned by a sport.
 *
 * Storage is looked up on use, because a browser may refuse even the lookup.
 *
 * @param key - Key that no other record uses.
 * @param browser - Window whose storage is used.
 */
export function deviceAppearanceStore(
	key: string,
	browser: AppearanceBrowser,
): AppearanceStore {
	return {
		read: () => browser.localStorage.getItem(key),
		write: (choice) => browser.localStorage.setItem(key, choice),
	};
}
