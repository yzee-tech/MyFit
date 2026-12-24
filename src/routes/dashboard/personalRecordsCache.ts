/**
 * The dashboard personal records card's saved rows, kept on the phone (localStorage): reopening the dashboard
 * shows them immediately (after dropping any row whose date has aged out of today's 7-day window, or any
 * volume milestone computed under a different weight unit) while the server is asked in the background; the
 * fresh answer then replaces them. One entry per account.
 */
import { localDateKey, type PersonalRecordRow, type PersonalRecordsResult } from '$lib/utils/personalRecords';
import type { WeightUnit } from '$lib/utils/prismaEnums';

/** Bump when the saved shape or rules change: a save with another version is ignored and replaced on the next answer */
export const PERSONAL_RECORDS_CACHE_VERSION = 2;

export type SavedPersonalRecords = {
	version: number;
	homeWeightUnit?: WeightUnit;
	rows: PersonalRecordRow[];
};

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function personalRecordsCacheKey(userId: string): string {
	return `personalRecords:${userId}`;
}

/**
 * Reads cached rows for `userId` and filters out any row whose `dayKey` is older than `windowFrom` (local YYYY-MM-DD)
 * or after `windowTo` (local YYYY-MM-DD). If `homeWeightUnit` changed since caching, drops cached `volume` milestone
 * rows (whose threshold was evaluated in the previous unit) until the background refresh completes.
 */
export function readPersonalRecordsCache(
	storage: KeyValueStorage,
	userId: string,
	windowFrom: Date,
	windowTo: Date,
	homeWeightUnit?: WeightUnit
): PersonalRecordsResult | null {
	try {
		const raw = storage.getItem(personalRecordsCacheKey(userId));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as SavedPersonalRecords;
		if (!parsed || parsed.version !== PERSONAL_RECORDS_CACHE_VERSION || !Array.isArray(parsed.rows)) return null;
		const minDayKey = localDateKey(windowFrom);
		const maxDayKey = localDateKey(windowTo);
		const unitMatches = !homeWeightUnit || !parsed.homeWeightUnit || parsed.homeWeightUnit === homeWeightUnit;
		const rows = parsed.rows.filter(
			(row) =>
				row &&
				typeof row.dayKey === 'string' &&
				row.dayKey >= minDayKey &&
				row.dayKey <= maxDayKey &&
				(row.kind === 'milestone'
					? unitMatches || row.milestoneType !== 'volume'
					: row.kind === 'exercise' && Array.isArray(row.items) && row.items.length > 0)
		);
		const totalRecords = rows.reduce((sum, row) => sum + (row.kind === 'exercise' ? row.items.length : 1), 0);
		return { rows, totalRecords };
	} catch {
		return null;
	}
}

export function savePersonalRecordsCache(
	storage: KeyValueStorage,
	userId: string,
	result: PersonalRecordsResult,
	homeWeightUnit?: WeightUnit
): void {
	try {
		const value: SavedPersonalRecords = {
			version: PERSONAL_RECORDS_CACHE_VERSION,
			...(homeWeightUnit ? { homeWeightUnit } : {}),
			rows: result.rows
		};
		storage.setItem(personalRecordsCacheKey(userId), JSON.stringify(value));
	} catch {
		// Full or blocked storage falls back to waiting on the network next open
	}
}
