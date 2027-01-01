/// <reference types="vite/client" />

import { randomId } from "../../core/randomId.ts";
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
	/** Opaque one-shot handoff, never part of a roster, session or export. */
	matchStartIntent: "matchplanner:matchStartIntent:v1",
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

export function teamScopeEmpty(teamId: string): boolean {
	return [...TEAM_SCOPED_KEYS, STORAGE_KEYS.matchStartIntent].every(
		(key) => readItemChecked(teamScoped(key, teamId))?.value === null,
	);
}

/**
 * Move everything saved for team `oldId` to team `newId` (#135: a device
 * adopting the id a Drive folder belongs to). Keep source data until the
 * new copies and identity are acknowledged.
 */
export function moveTeamScopedData(
	oldId: string,
	newId: string,
	commitIdentity: () => boolean,
): boolean {
	const entries: {
		source: string;
		destination: string;
		value: string | null;
	}[] = [];
	for (const key of TEAM_SCOPED_KEYS) {
		const source = teamScoped(key, oldId);
		const destination = teamScoped(key, newId);
		const previous = readItemChecked(source);
		const target = readItemChecked(destination);
		if (
			previous === null ||
			target === null ||
			(target.value !== null && target.value !== previous.value)
		)
			return false;
		entries.push({ source, destination, value: previous.value });
	}
	if (!clearMatchStartIntent(oldId) || !clearMatchStartIntent(newId))
		return false;
	for (const { source, destination, value } of entries) {
		if (readItemChecked(source)?.value !== value) return false;
		const target = readItemChecked(destination);
		if (target === null) return false;
		if (target.value === value) continue;
		if (
			target.value !== null ||
			value === null ||
			!replaceItemChecked(destination, null, value)
		)
			return false;
	}
	if (
		entries.some(
			({ source, destination, value }) =>
				readItemChecked(source)?.value !== value ||
				readItemChecked(destination)?.value !== value,
		)
	)
		return false;
	if (!commitIdentity()) return false;
	for (const { source, value } of entries) {
		if (value !== null && readItemChecked(source)?.value === value)
			removeItem(source);
	}
	return true;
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

export interface MatchStartSnapshot {
	readonly draft: string | null;
	readonly setup: string | null;
}

/** Read the exact pair once. An unavailable store is different from an absent setup. */
export function readMatchStartSnapshot(
	teamId: string,
): MatchStartSnapshot | null {
	const draft = storedKey(teamScoped(STORAGE_KEYS.draft, teamId));
	const setup = storedKey(teamScoped(STORAGE_KEYS.matchSetup, teamId));
	if (draft === null || setup === null) return null;
	try {
		const saved = storage();
		return { draft: saved.getItem(draft), setup: saved.getItem(setup) };
	} catch {
		return null;
	}
}

function sameSnapshot(
	current: MatchStartSnapshot | null,
	expected: MatchStartSnapshot,
): boolean {
	return (
		current !== null &&
		current.draft === expected.draft &&
		current.setup === expected.setup
	);
}

function snapshotKey(key: string): string {
	return `${key}:snapshot`;
}

async function snapshotDigest(
	intent: string,
	snapshot: MatchStartSnapshot,
): Promise<string> {
	const bytes = new TextEncoder().encode(
		JSON.stringify([intent, snapshot.draft, snapshot.setup]),
	);
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
}

/** Invalidate a pending kickoff across tabs, including before a draft/setup mutation. */
export function clearMatchStartIntent(teamId: string): boolean {
	const key = storedKey(teamScoped(STORAGE_KEYS.matchStartIntent, teamId));
	if (key === null) return false;
	let cleared = false;
	try {
		const saved = storage();
		if (saved.getItem(key) !== null) saved.removeItem(key);
		cleared = saved.getItem(key) === null;
	} catch {
		// Without clearing the shared marker, a changed draft cannot be saved safely.
	}
	try {
		sessionStorage.removeItem(snapshotKey(key));
	} catch {
		// Clearing the shared marker already invalidates the pair.
	}
	return cleared;
}

/** The shared store holds only an opaque marker; the tab holds its salted
 * integrity digest, not a second copy of the draft, setup or age. */
export async function issueMatchStartIntent(
	teamId: string,
	expected: MatchStartSnapshot,
): Promise<string | null> {
	const key = storedKey(teamScoped(STORAGE_KEYS.matchStartIntent, teamId));
	if (
		key === null ||
		!clearMatchStartIntent(teamId) ||
		expected.draft === null ||
		!sameSnapshot(readMatchStartSnapshot(teamId), expected)
	)
		return null;
	try {
		const intent = randomId();
		const tab = `${intent}:${await snapshotDigest(intent, expected)}`;
		const saved = storage();
		if (
			!sameSnapshot(readMatchStartSnapshot(teamId), expected) ||
			saved.getItem(key) !== null
		)
			return null;
		sessionStorage.setItem(snapshotKey(key), tab);
		saved.setItem(key, intent);
		if (
			sameSnapshot(readMatchStartSnapshot(teamId), expected) &&
			saved.getItem(key) === intent &&
			sessionStorage.getItem(snapshotKey(key)) === tab
		)
			return intent;
	} catch {
		// A failed or partial write can never authorize a kickoff.
	}
	clearMatchStartIntent(teamId);
	return null;
}

/** Consume before awaiting integrity verification; an old URL cannot authorize
 * a new snapshot even when an older app changes storage without invalidation. */
export async function consumeMatchStartIntent(
	teamId: string,
	candidate: string | null,
	snapshot: MatchStartSnapshot | null,
): Promise<boolean> {
	const key = storedKey(teamScoped(STORAGE_KEYS.matchStartIntent, teamId));
	if (key === null) return false;
	try {
		const saved = storage();
		const tab = sessionStorage.getItem(snapshotKey(key));
		const shared = saved.getItem(key);
		// A different tab may have issued a newer intent; do not remove its marker.
		try {
			if (shared !== null && tab?.startsWith(`${shared}:`))
				saved.removeItem(key);
		} catch {
			// Still attempt to invalidate this tab's snapshot below.
		}
		try {
			sessionStorage.removeItem(snapshotKey(key));
		} catch {
			// Never grant unless both markers were removed.
		}
		if (
			candidate === null ||
			shared !== candidate ||
			tab === null ||
			!tab.startsWith(`${candidate}:`) ||
			snapshot === null ||
			snapshot.draft === null ||
			sessionStorage.getItem(snapshotKey(key)) !== null ||
			saved.getItem(key) !== null ||
			!sameSnapshot(readMatchStartSnapshot(teamId), snapshot)
		)
			return false;
		return (
			tab === `${candidate}:${await snapshotDigest(candidate, snapshot)}` &&
			sameSnapshot(readMatchStartSnapshot(teamId), snapshot)
		);
	} catch {
		return false;
	}
}

export function readItemChecked(key: string): { value: string | null } | null {
	try {
		const scoped = storedKey(key);
		return scoped === null ? null : { value: storage().getItem(scoped) };
	} catch {
		return null;
	}
}

export function replaceItemChecked(
	key: string,
	expected: string | null,
	value: string,
): boolean {
	try {
		const scoped = storedKey(key);
		if (scoped === null) return false;
		const saved = storage();
		if (saved.getItem(scoped) !== expected) return false;
		saved.setItem(scoped, value);
		return saved.getItem(scoped) === value;
	} catch {
		return false;
	}
}

export function removeItemChecked(
	key: string,
	expected: string | null,
): boolean {
	try {
		const scoped = storedKey(key);
		if (scoped === null) return false;
		const saved = storage();
		if (saved.getItem(scoped) !== expected) return false;
		if (expected !== null) saved.removeItem(scoped);
		return saved.getItem(scoped) === null;
	} catch {
		return false;
	}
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
		clearMatchStartIntent(teamId);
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
