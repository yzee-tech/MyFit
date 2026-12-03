import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { profileDates } from '../support/profileDates';

const DAY_MS = 24 * 60 * 60 * 1000;
const LA_FMT = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'America/Los_Angeles',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

/** Local YYYY-MM-DD in America/Los_Angeles for an instant */
const laDay = (date: Date) => LA_FMT.format(date);

test('profileDates stays DST-safe and inside the 372-day server window on every day of a full leap year', () => {
	// Full 366-day leap year (2028) plus PST/PDT switch days and year rollovers, checked at both 00:01Z and 23:59Z
	const samples: Date[] = [];
	for (let dayOffset = 0; dayOffset < 366; dayOffset++) {
		samples.push(new Date(Date.UTC(2028, 0, 1 + dayOffset, 0, 1, 0)));
		samples.push(new Date(Date.UTC(2028, 0, 1 + dayOffset, 23, 59, 0)));
	}
	// Also explicitly check 2026-2027 PST/PDT transitions
	for (const iso of [
		'2026-03-08T00:01:00Z',
		'2026-03-08T23:59:00Z',
		'2026-11-01T00:01:00Z',
		'2026-11-01T23:59:00Z',
		'2026-12-31T23:59:00Z',
		'2027-01-01T00:01:00Z'
	]) {
		samples.push(new Date(iso));
	}

	for (const ref of samples) {
		const d = profileDates(ref);
		// `now` is evening on LA local day `today`, while UTC is already the next day
		expect(laDay(d.now)).toBe(d.today.isoDay);
		expect(d.now.toISOString().slice(0, 10)).not.toBe(d.today.isoDay);

		// Seeded workouts land on their exact LA local days
		expect(laDay(d.sameDayMorning)).toBe(d.today.isoDay);
		expect(laDay(d.prevDayEvening)).toBe(d.yesterday.isoDay);
		expect(d.prevDayEvening.toISOString().slice(0, 10)).toBe(d.today.isoDay);
		expect(laDay(d.oldestCellWorkout)).toBe(d.oldestCell.isoDay);

		// Oldest cell workout is always strictly inside src/routes/profile/+page.server.ts's 372-day window
		const serverGraphStart = ref.getTime() - 372 * DAY_MS;
		expect(d.oldestCellWorkout.getTime()).toBeGreaterThan(serverGraphStart);
	}
});

test('profile.spec.ts does not hardcode calendar years that can expire against the server clock', () => {
	const source = fs.readFileSync(path.resolve(process.cwd(), 'tests/models/profile.spec.ts'), 'utf8');
	expect(source).not.toMatch(/new Date\(\s*['"]20\d\d-/);
	expect(source).not.toMatch(/Date\.UTC\(\s*20\d\d/);
});
