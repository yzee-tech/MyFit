/**
 * Dates for tests that seed a 6-week block and then ask the server about a day inside it.
 * The server checks the block against the real clock too (a block past its planned weeks is
 * paused), so fixed calendar dates expire. These move a fixed Oct 20 2026 based date forward by a
 * whole number of days, so the block always started 35 to 36 days ago on the real clock: day 36 to 37
 * of 42, inside week 6 (the deload). Whole days keep the time of day, and Shanghai has no daylight
 * saving, so every day count in the tests stays the same.
 */
const DAY = 86400000;
const BASE = Date.parse('2026-10-20T10:00:00Z');

export const BLOCK_SHIFT_MS = (Math.floor((Date.now() - BASE) / DAY) - 35) * DAY;

export function shiftBlockDate(iso: string): Date {
	return new Date(Date.parse(iso) + BLOCK_SHIFT_MS);
}

export function shiftBlockIso(iso: string): string {
	return shiftBlockDate(iso).toISOString();
}
