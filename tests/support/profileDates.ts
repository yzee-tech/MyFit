/**
 * Relative, DST-safe dates for tests/models/profile.spec.ts (which runs in America/Los_Angeles).
 *
 * src/routes/profile/+page.server.ts queries workouts from the last 372 days on the server's real
 * clock, so hardcoded calendar dates expire. Anchoring to today's UTC date with hours that land on
 * the same LA local day in both winter (PST, UTC-8) and summer (PDT, UTC-7) keeps the tests valid
 * on every day of the year, across DST transitions and leap years, without touching global Date.
 */

export type CalendarDay = {
	/** M/D/YYYY as rendered by day.date.toLocaleDateString() under en-US */
	cellLabel: string;
	/** "Nov 24, 2025" as rendered by WorkoutActivityGraph's popover */
	popoverDate: string;
	/** YYYY-MM-DD */
	isoDay: string;
};

function describeCalendarDay(utcMidnight: Date): CalendarDay {
	const year = utcMidnight.getUTCFullYear();
	const month = utcMidnight.getUTCMonth();
	const day = utcMidnight.getUTCDate();
	const noon = new Date(Date.UTC(year, month, day, 12, 0, 0));
	return {
		cellLabel: `${month + 1}/${day}/${year}`,
		popoverDate: noon.toLocaleDateString('en-US', {
			month: 'short',
			day: 'numeric',
			year: 'numeric',
			timeZone: 'UTC'
		}),
		isoDay: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
	};
}

export function profileDates(reference: Date = new Date()) {
	const y = reference.getUTCFullYear();
	const m = reference.getUTCMonth();
	const d = reference.getUTCDate();

	// 04:00Z on UTC day D is 8 pm PST (UTC-8) or 9 pm PDT (UTC-7) on LA local day D-1,
	// so UTC is already the next day in both winter and summer.
	const now = new Date(Date.UTC(y, m, d, 4, 0, 0));

	// LA local days relative to `now`
	const todayUtc = new Date(Date.UTC(y, m, d - 1));
	const yesterdayUtc = new Date(Date.UTC(y, m, d - 2));
	const twoDaysAgoUtc = new Date(Date.UTC(y, m, d - 3));

	// 18:00Z on D-1 is 10 am PST / 11 am PDT on LA local day D-1 (while `now` is UTC day D)
	const sameDayMorning = new Date(Date.UTC(y, m, d - 1, 18, 0, 0));
	// 05:00Z on D-1 is 9 pm PST / 10 pm PDT on LA local day D-2 (while UTC is already D-1)
	const prevDayEvening = new Date(Date.UTC(y, m, d - 1, 5, 0, 0));

	// First cell of the 53-week grid: local today minus 364 days, snapped back to Sunday.
	// 20:00Z is 12 pm PST / 1 pm PDT (noon in LA) and is always within the server's 372-day window.
	const yearAgo = new Date(Date.UTC(y, m, d - 1 - 364));
	const gridStartSunday = new Date(
		Date.UTC(yearAgo.getUTCFullYear(), yearAgo.getUTCMonth(), yearAgo.getUTCDate() - yearAgo.getUTCDay())
	);
	const oldestCellWorkout = new Date(
		Date.UTC(gridStartSunday.getUTCFullYear(), gridStartSunday.getUTCMonth(), gridStartSunday.getUTCDate(), 20, 0, 0)
	);

	return {
		now,
		today: describeCalendarDay(todayUtc),
		yesterday: describeCalendarDay(yesterdayUtc),
		twoDaysAgo: describeCalendarDay(twoDaysAgoUtc),
		oldestCell: describeCalendarDay(gridStartSunday),
		sameDayMorning,
		prevDayEvening,
		oldestCellWorkout
	};
}
