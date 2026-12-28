/// <reference types="vite/client" />

import {
	practiceDocument,
	practiceMount,
	practicePreviewOrigin,
	practiceStorageKey,
	validPracticeToken,
} from "./practiceScope.ts";

const base = import.meta.env?.BASE_URL ?? "";
const practiceEnabled =
	import.meta.env?.VITE_MATCHPLANNER_PREVIEW === "1" &&
	typeof window !== "undefined" &&
	practiceMount(base) &&
	practicePreviewOrigin(location.origin);
const documentMode =
	import.meta.env?.VITE_MATCHPLANNER_PREVIEW === "1" &&
	typeof document !== "undefined"
		? practiceDocument(
				base,
				location.origin,
				location.pathname,
				document.documentElement.getAttribute("data-practice-page"),
			)
		: "ordinary";
const page =
	documentMode === "ordinary" || documentMode === "denied"
		? null
		: documentMode;
export const practiceDenied = documentMode === "denied";
const marker = `preview:${base}:practice-token`;
function currentToken(): string | null {
	try {
		const token = sessionStorage.getItem(marker);
		return validPracticeToken(token) ? token : null;
	} catch {
		return null;
	}
}
const token = page ? currentToken() : null;
export const practiceRoute = page;
function practiceKey(key: string): string | null {
	return practiceStorageKey(base, token, currentToken(), key);
}
export function practiceActive(): boolean {
	return page !== null && token !== null && token === currentToken();
}

export function guardPracticePage(): void {
	if (!page) return;
	window.addEventListener("pageshow", (event) => {
		if (event.persisted && currentToken() !== token) location.reload();
	});
}

/**
 * The only module that touches the browser's localStorage. It lists every key
 * the app saves, so "clear all saved data" can never miss one, and it absorbs
 * storage errors (private browsing, quota, disabled storage): the app keeps
 * working for the current tab, it just won't remember across reloads.
 */

export function practiceInvitationAvailable(): boolean {
	return (
		practiceEnabled &&
		!practiceDenied &&
		(page !== null ||
			location.pathname === base ||
			location.pathname === `${base}index.html`)
	);
}

export function beginPractice(): boolean {
	if (!page || currentToken() !== null) return false;
	try {
		const next = crypto.randomUUID();
		if (!validPracticeToken(next)) return false;
		sessionStorage.setItem(marker, next);
		return true;
	} catch {
		return false;
	}
}

export function clearPractice(): void {
	if (!practiceActive()) return;
	const prefix = practiceKey("");
	if (!prefix) return;
	const keys = Array.from({ length: sessionStorage.length }, (_, index) =>
		sessionStorage.key(index),
	);
	sessionStorage.removeItem(marker);
	for (const key of keys)
		if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
}

/** Every key the app saves. Bump the version suffix if a value's shape changes. */
export const STORAGE_KEYS = {
	/** The squad being set up on the setup screen. */
	draft: "matchplanner:draft:v1",
	/** The match in progress, so a reload resumes it. */
	session: "matchplanner:session:v1",
	/** The next match's own substitution rules and the coach's changes to its proposal (#171). */
	matchSetup: "matchplanner:matchSetup:v1",
	/** The coach's name, recorded in files they save. */
	coachName: "matchplanner:coach:v1",
	/** Reports of the last finished matches, newest first. */
	reports: "matchplanner:reports:v1",
	/** Match files of the matches played and imported, for the history. */
	matches: "matchplanner:matches:v1",
	/** Availability and development notes per player, for the history (#58). */
	playerNotes: "matchplanner:playerNotes:v1",
	/** Drive folder id chosen via the Picker for backup/restore (#70). */
	driveFolderId: "matchplanner:driveFolderId:v1",
	/** That folder's display name, so the coach can see where it is (#70). */
	driveFolderName: "matchplanner:driveFolderName:v1",
	/** The teams a coach runs, and which one is active (#118). Not itself
	 * team-scoped - it is the list teamScoped() needs a team id from. */
	teams: "matchplanner:teams:v1",
	/** Names this device in the files it writes to Drive (#135). Not
	 * team-scoped: a device is one device whichever team is active. */
	deviceId: "matchplanner:deviceId:v1",
} as const;

// Deliberately absent from STORAGE_KEYS, and never written to localStorage:
// the Drive backup password (#81). It lives only in memory for the length
// of one backup/restore call - see driveBackup.ts.

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/**
 * Every key that holds one team's own data (#118): everything except
 * coachName (the coach's own identity, not a team's) and teams (the list of
 * teams itself, read before a team id is even known).
 */
const TEAM_SCOPED_KEYS: readonly StorageKey[] = [
	STORAGE_KEYS.draft,
	STORAGE_KEYS.session,
	STORAGE_KEYS.matchSetup,
	STORAGE_KEYS.reports,
	STORAGE_KEYS.matches,
	STORAGE_KEYS.playerNotes,
	STORAGE_KEYS.driveFolderId,
	STORAGE_KEYS.driveFolderName,
];

/**
 * `key`, scoped to one team: two teams never read or write each other's
 * draft, matches, player notes, session, reports or Drive folder choice.
 */
export function teamScoped(key: StorageKey, teamId: string): string {
	return `${key}:${teamId}`;
}

/**
 * Move everything saved for team `oldId` to team `newId` (#135: a device
 * adopting the id a Drive folder belongs to), leaving nothing under the
 * old id.
 */
export function moveTeamScopedData(oldId: string, newId: string): void {
	for (const key of TEAM_SCOPED_KEYS) {
		const value = readItem(teamScoped(key, oldId));
		if (value !== null) writeItem(teamScoped(key, newId), value);
		removeItem(teamScoped(key, oldId));
	}
}

/** Preview data survives navigation in this tab, never in the release's storage. */
export function isPreview(): boolean {
	return import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1";
}

function storedKey(key: string): string | null {
	if (import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceDenied)
		return null;
	if (import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceRoute)
		return practiceKey(key);
	return isPreview() ? `preview:${import.meta.env.BASE_URL}:${key}` : key;
}

function storage(): Storage {
	return isPreview() ? sessionStorage : localStorage;
}

/** The saved value, or null if there is none or storage is unavailable. */
export function readItem(key: string): string | null {
	try {
		const scoped = storedKey(key);
		return scoped === null ? null : storage().getItem(scoped);
	} catch {
		return null;
	}
}

export function writeItem(key: string, value: string): void {
	try {
		const scoped = storedKey(key);
		if (scoped !== null) storage().setItem(scoped, value);
	} catch {
		// Not fatal: the in-memory state still works for this tab.
	}
}

export function removeItem(key: string): void {
	try {
		const scoped = storedKey(key);
		if (scoped !== null) storage().removeItem(scoped);
	} catch {
		// Nothing saved, or storage unavailable: either way it is gone.
	}
}

/**
 * Remove everything the app has saved, leaving other sites' data alone.
 * `teamIds` must list every team the coach has (teamStorage.ts's
 * listTeams()), so every team's scoped data is cleared, not just the
 * active one's.
 */
export function clearAppData(teamIds: readonly string[]): void {
	removeItem(STORAGE_KEYS.coachName);
	removeItem(STORAGE_KEYS.teams);
	removeItem(STORAGE_KEYS.deviceId);
	for (const teamId of teamIds) {
		for (const key of TEAM_SCOPED_KEYS) removeItem(teamScoped(key, teamId));
	}
}

/** Prefix of the offline caches this app's service worker creates. */
export const CACHE_PREFIX = "matchplanner-v";
/** The cache name used before caches were named after the app version. */
export const LEGACY_CACHE_NAMES: readonly string[] = ["fotbollsbyten-v1"];

/** The offline cache for one app version, e.g. "matchplanner-v0.4.0". */
export function cacheName(version: string): string {
	return `${CACHE_PREFIX}${version}`;
}

/**
 * Whether a cache belongs to this app. Every aydabd.github.io site shares one
 * browser origin, so only these may ever be deleted.
 */
export function isOwnCache(name: string): boolean {
	return (
		(name.startsWith(CACHE_PREFIX) && name.length > CACHE_PREFIX.length) ||
		LEGACY_CACHE_NAMES.includes(name)
	);
}
