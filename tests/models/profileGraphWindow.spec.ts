import { test, expect } from '@playwright/test';
import { activityGraphWeeks, activityGraphWindow, type CivilDay } from '../../src/lib/utils/activityGraphWindow';

// The Profile graph's window: it starts on the Sunday on or before (today minus 364 days) and ends on the Saturday
// of today's week, 53 week columns. Pure arithmetic on year/month/day numbers, so these checks need no time zone

const day = (year: number, month: number, d: number): CivilDay => ({ year, month, day: d });

test('the graph window starts on the Sunday 52 weeks before this week and ends on this week’s Saturday', () => {
	const cases: [CivilDay, CivilDay, CivilDay][] = [
		// A Wednesday, a Sunday and a Saturday of the same week
		[day(2026, 12, 9), day(2025, 12, 7), day(2026, 12, 12)],
		[day(2026, 12, 6), day(2025, 12, 7), day(2026, 12, 12)],
		[day(2026, 12, 12), day(2025, 12, 7), day(2026, 12, 12)],
		// The year's edges: the window runs over the New Year
		[day(2027, 1, 1), day(2025, 12, 28), day(2027, 1, 2)],
		[day(2026, 12, 31), day(2025, 12, 28), day(2027, 1, 2)],
		// A leap day, and a Sunday where clocks change in the US (plain arithmetic: no hour is ever added)
		[day(2028, 2, 29), day(2027, 2, 28), day(2028, 3, 4)],
		[day(2026, 3, 8), day(2025, 3, 9), day(2026, 3, 14)]
	];
	for (const [today, start, end] of cases) {
		expect(activityGraphWindow(today), `today ${today.year}-${today.month}-${today.day}`).toEqual({
			start,
			end,
			weeks: 53
		});
	}
});

test('the graph grid is 53 Sunday-to-Saturday columns of consecutive days, for every day of five years', () => {
	// Reference: UTC midnights, which have no clock changes
	const utc = (c: CivilDay) => Date.UTC(c.year, c.month - 1, c.day);
	const DAY = 86400000;
	const wrong: string[] = [];
	for (let t = Date.UTC(2024, 0, 1); t <= Date.UTC(2028, 11, 31); t += DAY) {
		const date = new Date(t);
		const today = day(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
		const weeks = activityGraphWeeks(today);
		const days = weeks.flat();
		const ok =
			weeks.length === 53 &&
			weeks.every((week) => week.length === 7) &&
			new Date(utc(days[0])).getUTCDay() === 0 &&
			new Date(utc(days[days.length - 1])).getUTCDay() === 6 &&
			// Today is in the last column, and the days follow each other one by one
			weeks[52].some((d) => utc(d) === t) &&
			days.every((d, i) => i === 0 || utc(d) - utc(days[i - 1]) === DAY);
		if (!ok) wrong.push(`${today.year}-${today.month}-${today.day}`);
	}
	expect(wrong).toEqual([]);
});
