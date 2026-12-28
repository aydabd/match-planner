import type { RecoveryLocation } from "./recoveryScope.js";
import {
	openHistory,
	openRecovery,
	type RecoveryDependencies,
	type RecoveryLockManager,
	type RecoveryOpenResult,
} from "./recoveryStorage.js";

export type BrowserRecoveryConfig = Omit<
	RecoveryLocation,
	"origin" | "pathname"
> &
	Pick<RecoveryDependencies, "maxCharacters">;

export interface BrowserRecoveryContext {
	readonly location: Pick<Location, "origin" | "pathname">;
	readonly localStorage: NonNullable<
		ReturnType<RecoveryDependencies["persistent"]>
	>;
	readonly sessionStorage: NonNullable<
		ReturnType<RecoveryDependencies["session"]>
	>;
	readonly navigator: { readonly locks?: RecoveryLockManager };
}

/** Call only after explicit recovery opt-in. */
export function openBrowserRecovery(
	config: BrowserRecoveryConfig,
	browser: BrowserRecoveryContext,
): Promise<RecoveryOpenResult> {
	return openBrowserRecord(config, browser, openRecovery);
}

/** Call only after explicit history opt-in. */
export function openBrowserHistory(
	config: BrowserRecoveryConfig,
	browser: BrowserRecoveryContext,
): Promise<RecoveryOpenResult> {
	return openBrowserRecord(config, browser, openHistory);
}

// Browser storage getters stay lazy.
function openBrowserRecord(
	config: BrowserRecoveryConfig,
	browser: BrowserRecoveryContext,
	open: typeof openRecovery,
): Promise<RecoveryOpenResult> {
	const { maxCharacters, ...location } = config;
	return open(
		{
			...location,
			origin: browser.location.origin,
			pathname: browser.location.pathname,
		},
		{
			persistent: () => browser.localStorage,
			session: () => browser.sessionStorage,
			locks: () => browser.navigator.locks,
			maxCharacters,
		},
	);
}
