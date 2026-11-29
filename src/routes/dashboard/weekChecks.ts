/**
 * The dashboard week strip's saved checkmarks, kept on the phone (localStorage): which days of the week had a
 * workout. Reopening the dashboard shows them at once while the server is asked again; the fresh answer then
 * replaces them, on screen and here. One entry per account, replaced on every answer, so it never grows. An
 * empty week is saved as empty, or every open of a workout-less week would wait on the server again. "Update
 * app" clears it (clearStorageForUpdate keeps only its own keys), which just means one normal load.
 */

/** What's saved: the week's Sunday (local YYYY-MM-DD) and the days (0 = Sunday) with a workout */
export type SavedWeekChecks = { weekFrom: string; days: number[] };

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The checks' storage, or null when even reading the localStorage property throws (storage blocked) */
export function weekChecksStorage(): KeyValueStorage | null {
	try {
		return localStorage;
	} catch {
		return null;
	}
}

/** local YYYY-MM-DD; never toISOString, which is UTC and can be the day before or after the phone's day */
export function localDayKey(date: Date) {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

/** Per account, so a phone another account also signs into never shows this account's week */
export function weekChecksKey(userId: string) {
	return `weekStripChecks:${userId}`;
}

/**
 * The saved checks for the week starting on weekFrom, or null when there are none, they're unreadable, or
 * they're another week's: another week's checks are never shown, not even for one frame
 */
export function readWeekChecks(storage: KeyValueStorage, userId: string, weekFrom: Date): Set<number> | null {
	try {
		const raw = storage.getItem(weekChecksKey(userId));
		if (!raw) return null;
		const saved = JSON.parse(raw) as SavedWeekChecks;
		if (saved.weekFrom !== localDayKey(weekFrom) || !Array.isArray(saved.days)) return null;
		return new Set(saved.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6));
	} catch {
		return null;
	}
}

/** Saves the week's checks, replacing the older week's; an empty week is saved as empty */
export function saveWeekChecks(storage: KeyValueStorage, userId: string, weekFrom: Date, days: Set<number>) {
	try {
		const value: SavedWeekChecks = { weekFrom: localDayKey(weekFrom), days: [...days].sort((a, b) => a - b) };
		storage.setItem(weekChecksKey(userId), JSON.stringify(value));
	} catch {
		// A full or blocked storage just means the next open waits for the server again
	}
}
