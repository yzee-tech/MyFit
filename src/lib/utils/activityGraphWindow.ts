/**
 * The Profile activity graph's window: 53 Sunday-to-Saturday columns that start on the Sunday on or before
 * (today minus 364 days) and end on the Saturday of today's week, so today is always in the last column.
 *
 * Days are plain year/month/day numbers and days are added as whole days (a count of days since 1970-01-01),
 * never as hours and never through a Date, so a clock change or the phone's time zone cannot move a day.
 * A Date is only made at the edge, when a cell's label is drawn
 */

/** A calendar day as numbers (month 1-12) */
export type CivilDay = { year: number; month: number; day: number };

export const ACTIVITY_GRAPH_WEEKS = 53;

/** Days since 1970-01-01 of a calendar day (the proleptic Gregorian calendar) */
function daysFromCivil({ year, month, day }: CivilDay): number {
	const y = month <= 2 ? year - 1 : year;
	const era = Math.floor(y / 400);
	const yearOfEra = y - era * 400;
	const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
	const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
	return era * 146097 + dayOfEra - 719468;
}

/** The calendar day that is the given number of days since 1970-01-01 */
function civilFromDays(days: number): CivilDay {
	const z = days + 719468;
	const era = Math.floor(z / 146097);
	const dayOfEra = z - era * 146097;
	const yearOfEra = Math.floor(
		(dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365
	);
	const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
	const mp = Math.floor((5 * dayOfYear + 2) / 153);
	const day = dayOfYear - Math.floor((153 * mp + 2) / 5) + 1;
	const month = mp < 10 ? mp + 3 : mp - 9;
	return { year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

/** 0 = Sunday ... 6 = Saturday (1970-01-01 was a Thursday) */
function weekday(days: number): number {
	return (((days + 4) % 7) + 7) % 7;
}

/** The window for a given today: its first Sunday, its last Saturday and the number of week columns */
export function activityGraphWindow(today: CivilDay): { start: CivilDay; end: CivilDay; weeks: number } {
	const back = daysFromCivil(today) - 364;
	const start = back - weekday(back);
	return {
		start: civilFromDays(start),
		end: civilFromDays(start + ACTIVITY_GRAPH_WEEKS * 7 - 1),
		weeks: ACTIVITY_GRAPH_WEEKS
	};
}

/** The window's days as columns (oldest first), each a Sunday-to-Saturday week of 7 days */
export function activityGraphWeeks(today: CivilDay): CivilDay[][] {
	const start = daysFromCivil(activityGraphWindow(today).start);
	return Array.from({ length: ACTIVITY_GRAPH_WEEKS }, (_, week) =>
		Array.from({ length: 7 }, (_, dayOfWeek) => civilFromDays(start + week * 7 + dayOfWeek))
	);
}
