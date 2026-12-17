import { test, expect, type Page } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import { createId } from '@paralleldrive/cuid2';
import { sundayWeek } from '../../src/lib/utils/stats';
import { createExercises, quickAdd, saveWorkout } from './commonFunctions';
import { seedTemplateSplitAndMeso } from '../support/blocks';
import { holdFirstResponse } from '../support/holdFirstResponse';

const prisma = new PrismaClient();

const day = (page: Page, idx: number) => page.getByTestId(`week-day-${idx}`);

/** A saved workout at a moment */
async function seedWorkout(userId: string, startedAt: Date) {
	await prisma.workout.create({
		data: { userId, userBodyweight: 80, startedAt, endedAt: new Date(startedAt.getTime() + 45 * 60000) }
	});
}

/** The localStorage key the week strip saves its checks under (kept in step with src/routes/dashboard/weekChecks.ts) */
const weekChecksKey = (userId: string) => `weekStripChecks:${userId}`;

/** local YYYY-MM-DD, the format the week's Sunday is saved in (never toISOString: that's UTC, a day off near midnight) */
const localDay = (date: Date) =>
	`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Saved checks in place before the page's own code runs (setting them after the load would prove nothing) */
async function seedWeekChecks(page: Page, userId: string, weekFrom: Date, days: number[]) {
	await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
		key: weekChecksKey(userId),
		value: { weekFrom: localDay(weekFrom), days }
	});
}

/** What's saved for the week strip right now (null when nothing is) */
const savedWeekChecks = (page: Page, userId: string) =>
	page.evaluate((key) => {
		const raw = localStorage.getItem(key);
		return raw ? JSON.parse(raw) : null;
	}, weekChecksKey(userId));

test('Dashboard: this week Sunday to Saturday, a check on each day with a workout', async ({ page, userData }) => {
	const userId = userData.userId;
	await seedTemplateSplitAndMeso(userData.userId);
	await prisma.workout.deleteMany({ where: { userId } });

	// The page's clock stays at midday today, so passing midnight during the test can't move the days
	const midday = new Date();
	midday.setHours(12, 0, 0, 0);
	await page.clock.setFixedTime(midday);
	const week = sundayWeek(midday);
	const at = (dayIdx: number, hours: number, minutes = 0) => {
		const date = new Date(week.days[dayIdx]);
		date.setHours(hours, minutes);
		return date;
	};
	// Two workouts on Monday (one check), one on Thursday
	await seedWorkout(userId, at(1, 7));
	await seedWorkout(userId, at(1, 18));
	await seedWorkout(userId, at(4, 18));
	// The edges: Saturday before, late; the Sunday after, just past midnight
	const before = new Date(week.from);
	before.setMinutes(-30);
	await seedWorkout(userId, before);
	const after = new Date(week.to);
	after.setMinutes(10);
	await seedWorkout(userId, after);

	await page.goto('/dashboard');
	await expect(page.getByRole('heading', { level: 2 })).toHaveText('Dashboard');
	await expect(page.getByTestId('week-strip')).toContainText('This week');
	// A check never shows on a day after today, so Monday's and Thursday's only count once they've passed
	const expected = [0, 1, 2, 3, 4, 5, 6].map((idx) => String((idx === 1 || idx === 4) && idx <= midday.getDay()));
	await expect(day(page, 1)).toHaveAttribute('data-done', expected[1]);
	const done = await Promise.all([0, 1, 2, 3, 4, 5, 6].map((idx) => day(page, idx).getAttribute('data-done')));
	expect(done).toEqual(expected);
	// Today is marked; days show their date unless done; no count of workouts
	await expect(day(page, midday.getDay())).toHaveAttribute('data-today', 'true');
	await expect(page.locator('[data-today="true"]')).toHaveCount(1);
	await expect(day(page, 2)).toContainText(String(week.days[2].getDate()));
	await expect(page.getByTestId('week-strip')).not.toContainText('workouts');
});

test('Dashboard: a workout saved today shows its check back on the dashboard', async ({ page, userData }) => {
	await createExercises(userData.userId, ['Barbell rows']);
	// Pinned now, so a run across midnight can't move the saved workout out of the week. Not a later hour of the
	// day: the server refuses a workout that starts more than an hour after its own clock
	const pinned = new Date();
	await page.clock.setFixedTime(pinned);
	await page.goto('/dashboard');
	const today = day(page, pinned.getDay());
	await expect(today).toHaveAttribute('data-done', 'false');

	await page.goto('/workouts');
	await page.getByLabel('create-workout').click();
	await page.getByPlaceholder('Type here').fill('80');
	await page.getByRole('button', { name: 'Next' }).click();
	await quickAdd(page, ['Barbell rows']);
	await page.locator('[id="Barbell\\ rows-set-1-load"]').fill('40');
	await page.locator('[id="Barbell\\ rows-set-1-reps"]').fill('10');
	await page.locator('[id="Barbell\\ rows-set-1-RIR"]').fill('2');
	await page.getByTestId('Barbell rows-set-1-action').click();
	await page.getByRole('button', { name: 'Next' }).click();
	await saveWorkout(page);

	await page.goto('/dashboard');
	await expect(today).toHaveAttribute('data-done', 'true');
});

// The worker's tests share one test user, so clear its workouts for each test. (Each test gets its own browser
// context, so the saved checks in localStorage start empty without any clearing.)
test.beforeEach(async ({ userData }) => {
	await prisma.workout.deleteMany({ where: { userId: userData.userId } });
});

/** A fixed Saturday at midday: its whole week is in the past, so saved checks can't fall after "today" */
function lastSaturdayMidday() {
	const saturday = new Date();
	saturday.setHours(12, 0, 0, 0);
	saturday.setDate(saturday.getDate() - ((saturday.getDay() + 1) % 7));
	return saturday;
}

test.describe('Dashboard week strip: the saved checks', () => {
	// The point of these tests is where the checks come from: localStorage first, then the server's answer.
	// Block service workers, so a worker that starts controlling the page on a later navigation can never
	// serve a cached tRPC answer past the held or aborted route (which would hang the hold, or fake the save)
	test.use({ serviceWorkers: 'block' });

	test('Dashboard week strip: saved checks show at once, then the fresh answer replaces them', async ({
		page,
		userData
	}) => {
		const userId = userData.userId;
		const midday = lastSaturdayMidday();
		await page.clock.setFixedTime(midday);
		const week = sundayWeek(midday);
		const monday = new Date(week.days[1]);
		monday.setHours(7);
		await seedWorkout(userId, monday);
		// The phone has Thursday saved from the last open; the server will say only Monday is done
		await seedWeekChecks(page, userId, week.from, [4]);

		const held = await holdFirstResponse(page, /\/trpc\/stats\.weekWorkoutTimes/);
		await page.goto('/dashboard');
		await held.seen;
		// The server's answer is still held back, so these checks come from the save
		await expect(day(page, 4)).toHaveAttribute('data-done', 'true');
		await expect(day(page, 1)).toHaveAttribute('data-done', 'false');

		await held.release();
		// The fresh answer replaces them, on screen and in the save
		await expect(day(page, 1)).toHaveAttribute('data-done', 'true');
		await expect(day(page, 4)).toHaveAttribute('data-done', 'false');
		await expect.poll(() => savedWeekChecks(page, userId)).toEqual({ weekFrom: localDay(week.from), days: [1] });
	});

	test('Dashboard week strip: a new week does not show the saved checks', async ({ page, userData }) => {
		const userId = userData.userId;
		// Pinned to a Saturday at midday, then moved over the Sunday boundary
		const saturday = lastSaturdayMidday();
		await page.clock.setFixedTime(saturday);
		const week = sundayWeek(saturday);
		const friday = new Date(week.days[5]);
		friday.setHours(18);
		await seedWorkout(userId, friday);

		await page.goto('/dashboard');
		await expect(day(page, 5)).toHaveAttribute('data-done', 'true');
		// The week is saved by now; cross into the next week
		const nextSunday = new Date(week.to);
		nextSunday.setHours(12);
		await page.clock.setFixedTime(nextSunday);

		const held = await holdFirstResponse(page, /\/trpc\/stats\.weekWorkoutTimes/);
		await page.goto('/dashboard');
		await held.seen;
		// The answer is still held back: last week's save must not show, not even for a moment
		for (const idx of [0, 1, 2, 3, 4, 5, 6]) await expect(day(page, idx)).toHaveAttribute('data-done', 'false');
		await expect(day(page, 0)).toHaveAttribute('data-today', 'true');

		await held.release();
		// No workouts this week: still no checks, and the new (empty) week is what gets saved
		for (const idx of [0, 1, 2, 3, 4, 5, 6]) await expect(day(page, idx)).toHaveAttribute('data-done', 'false');
		await expect
			.poll(() => savedWeekChecks(page, userId))
			.toEqual({
				weekFrom: localDay(new Date(week.to)),
				days: []
			});
	});

	test('Dashboard week strip: an empty week is saved as empty', async ({ page, userData }) => {
		const userId = userData.userId;
		const midday = lastSaturdayMidday();
		await page.clock.setFixedTime(midday);
		const week = sundayWeek(midday);

		await page.goto('/dashboard');
		await expect(page.getByTestId('week-strip')).toContainText('This week');
		// Saved even with nothing checked, or every open of a workout-less week would wait on the server again
		await expect.poll(() => savedWeekChecks(page, userId)).toEqual({ weekFrom: localDay(week.from), days: [] });
	});

	test('Dashboard week strip: a failed request keeps the saved checks', async ({ page, userData }) => {
		const userId = userData.userId;
		const midday = lastSaturdayMidday();
		await page.clock.setFixedTime(midday);
		const week = sundayWeek(midday);
		await seedWeekChecks(page, userId, week.from, [2]);
		await page.route(/\/trpc\/stats\.weekWorkoutTimes/, (route) => route.abort());

		// Listening before the navigation: the request can fire the moment the strip mounts
		const requested = page.waitForRequest(/\/trpc\/stats\.weekWorkoutTimes/);
		await page.goto('/dashboard');
		await requested;
		// The request failed: the saved checks stay on screen and in storage
		await expect(day(page, 2)).toHaveAttribute('data-done', 'true');
		await expect(day(page, 3)).toHaveAttribute('data-done', 'false');
		await expect.poll(() => savedWeekChecks(page, userId)).toEqual({ weekFrom: localDay(week.from), days: [2] });
	});

	test('Dashboard week strip: a check never shows on a day after today', async ({ page, userData }) => {
		const userId = userData.userId;
		// Pinned to a Wednesday midday, so Friday is later this week: a check there would look done before it is
		const wednesday = new Date();
		wednesday.setHours(12, 0, 0, 0);
		wednesday.setDate(wednesday.getDate() - ((wednesday.getDay() + 7 - 3) % 7));
		await page.clock.setFixedTime(wednesday);
		const week = sundayWeek(wednesday);
		const monday = new Date(week.days[1]);
		monday.setHours(7);
		const friday = new Date(week.days[5]);
		friday.setHours(18);
		await seedWorkout(userId, monday);
		await seedWorkout(userId, friday);
		// Both days are saved from the last open, and the server will say both too
		await seedWeekChecks(page, userId, week.from, [1, 5]);

		const held = await holdFirstResponse(page, /\/trpc\/stats\.weekWorkoutTimes/);
		await page.goto('/dashboard');
		await held.seen;
		// Saved, with the answer still held: Monday shows, Friday does not
		await expect(day(page, 1)).toHaveAttribute('data-done', 'true');
		await expect(day(page, 5)).toHaveAttribute('data-done', 'false');

		await held.release();
		// Fresh: the same, and the save keeps what the server said (the strip hides it, the save stays true)
		await expect(day(page, 1)).toHaveAttribute('data-done', 'true');
		await expect(day(page, 5)).toHaveAttribute('data-done', 'false');
		await expect
			.poll(() => savedWeekChecks(page, userId))
			.toEqual({
				weekFrom: localDay(week.from),
				days: [1, 5]
			});
	});
});

/** The average brightness (0–255) of a box of the canvas, in CSS pixels from its top left */
async function brightness(canvas: ReturnType<Page['locator']>, box: { x: number; y: number; w: number; h: number }) {
	return canvas.evaluate((element, box) => {
		const canvasElement = element as HTMLCanvasElement;
		const scale = canvasElement.width / canvasElement.getBoundingClientRect().width;
		const data = canvasElement
			.getContext('2d')!
			.getImageData(box.x * scale, box.y * scale, Math.max(1, box.w * scale), Math.max(1, box.h * scale)).data;
		let total = 0;
		for (let idx = 0; idx < data.length; idx += 4) total += (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
		return total / (data.length / 4);
	}, box);
}

/** The brightest gridline in the chart's empty top part (pixels that aren't the background), 0–255 */
async function gridlineBrightness(canvas: ReturnType<Page['locator']>) {
	return canvas.evaluate((element) => {
		const canvasElement = element as HTMLCanvasElement;
		const { width, height } = canvasElement;
		const data = canvasElement
			.getContext('2d')!
			.getImageData(Math.round(width * 0.3), 0, 4, Math.round(height * 0.35)).data;
		const shades: number[] = [];
		for (let idx = 0; idx < data.length; idx += 4) {
			if (data[idx + 3] > 100) shades.push((data[idx] + data[idx + 1] + data[idx + 2]) / 3);
		}
		return shades.length ? shades.reduce((a, b) => a + b, 0) / shades.length : -1;
	});
}

test('Dashboard chart: Light, Dark and System redraw it in the theme’s colours, with no reload', async ({
	page,
	userData
}) => {
	const userId = userData.userId;
	await seedTemplateSplitAndMeso(userData.userId);
	const block = await prisma.mesocycle.findFirstOrThrow({ where: { userId, endDate: null } });
	await prisma.workout.deleteMany({ where: { userId } });
	const exercise = await prisma.exercise.findFirstOrThrow({ where: { userId } });
	for (const [daysAgo, load] of [
		[3, 40],
		[1, 60]
	]) {
		const startedAt = new Date(Date.now() - daysAgo * 86400000);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt,
				endedAt: new Date(startedAt.getTime() + 3600000),
				workoutOfMesocycle: { create: { mesocycleId: block.id } },
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: exercise.id,
							name: exercise.name,
							targetMuscleGroup: exercise.targetMuscleGroup,
							setType: 'Straight',
							repRangeStart: 8,
							repRangeEnd: 12,
							sets: { create: [0, 1, 2].map((setIndex) => ({ setIndex, reps: 10, load, RIR: 2, skipped: false })) }
						}
					]
				}
			}
		});
	}
	const theme = async (name: 'Light' | 'Dark' | 'System') => {
		await page.getByRole('button', { name: 'Toggle theme' }).locator('visible=true').first().click();
		await page.getByRole('menuitem', { name, exact: true }).click();
	};
	await page.goto('/dashboard');
	await theme('Light');
	const canvas = page.locator('canvas').first();
	await expect(canvas).toBeVisible();
	const size = (await canvas.boundingBox())!;
	// The area under the line at its right end (the newer, higher workout)
	const fill = { x: size.width * 0.82, y: size.height * 0.62, w: 6, h: 6 };
	await expect.poll(() => brightness(canvas, fill)).toBeGreaterThan(180);
	await expect.poll(() => gridlineBrightness(canvas)).toBeGreaterThan(110);

	await theme('Dark');
	await expect.poll(() => brightness(canvas, fill)).toBeLessThan(90);
	await expect.poll(() => gridlineBrightness(canvas)).toBeLessThan(80);

	await theme('Light');
	await expect.poll(() => brightness(canvas, fill)).toBeGreaterThan(180);

	// System follows the phone's setting as it changes
	await theme('System');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect.poll(() => brightness(canvas, fill)).toBeLessThan(90);
	await page.emulateMedia({ colorScheme: 'light' });
	await expect.poll(() => brightness(canvas, fill)).toBeGreaterThan(180);
});

test.describe('Dashboard personal records card', () => {
	test.use({ serviceWorkers: 'block' });

	test('hidden completely when 0 personal records exist, and shows no blank card on first-ever exercise log', async ({
		page,
		userData
	}) => {
		const userId = userData.userId;
		await createExercises(userId, ['Back squat']);
		const squat = await prisma.exercise.findFirstOrThrow({ where: { userId, name: 'Back squat' } });
		const midday = new Date();
		midday.setHours(12, 0, 0, 0);
		await page.clock.setFixedTime(midday);

		const trpcUrls: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('/trpc/')) trpcUrls.push(request.url());
		});

		// Empty history -> hidden
		await page.goto('/dashboard');
		await expect(page.getByTestId('week-strip')).toBeVisible();
		await expect(page.getByTestId('personal-records-section')).toHaveCount(0);

		// First-ever workout for Back squat -> still 0 PRs (no prior best to beat, and < 10 workouts)
		const yesterday = new Date(midday);
		yesterday.setDate(yesterday.getDate() - 1);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: yesterday,
				endedAt: new Date(yesterday.getTime() + 1800000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: squat.id,
							name: squat.name,
							targetMuscleGroup: squat.targetMuscleGroup,
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 8,
							sets: { create: [{ setIndex: 0, reps: 5, load: 100, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		const doneResp = page.waitForResponse(/\/trpc\/stats\.personalRecords/);
		await page.goto('/dashboard');
		await doneResp;
		await expect(page.getByTestId('personal-records-section')).toHaveCount(0);
		// The records ask on their own, so the week strip's answer never waits on them
		expect(trpcUrls.some((url) => url.includes('stats.weekWorkoutTimes'))).toBe(true);
		expect(trpcUrls.filter((url) => url.includes('stats.personalRecords') && url.includes('weekWorkoutTimes'))).toEqual(
			[]
		);
	});

	test('renders combined PR rows, milestone row, 3-row collapse + Show all / Show less, and navigates to stats & workout', async ({
		page,
		userData
	}) => {
		const userId = userData.userId;
		await page.setViewportSize({ width: 390, height: 844 });
		const names = ['Back squat', 'Deadlift', 'Bench press', 'Barbell curl'] as const;
		await createExercises(userId, [...names]);
		const [squat, deadlift, bench, curl] = await Promise.all(
			names.map((name) => prisma.exercise.findFirstOrThrow({ where: { userId, name } }))
		);

		const midday = new Date();
		midday.setHours(12, 0, 0, 0);
		await page.clock.setFixedTime(midday);

		const daysAgo = (n: number) => {
			const d = new Date(midday);
			d.setDate(d.getDate() - n);
			return d;
		};

		// 9 prior workouts before the 7-day window so the next workout crosses the 10th-workout milestone
		// and sets baselines for all 4 exercises
		for (let i = 0; i < 9; i++) {
			const at = daysAgo(20 - i);
			await prisma.workout.create({
				data: {
					userId,
					userBodyweight: 80,
					startedAt: at,
					endedAt: new Date(at.getTime() + 1800000),
					workoutExercises:
						i === 0
							? {
									create: [
										{
											exerciseIndex: 0,
											exerciseId: squat.id,
											name: squat.name,
											targetMuscleGroup: squat.targetMuscleGroup,
											setType: 'Straight',
											repRangeStart: 5,
											repRangeEnd: 8,
											sets: { create: [{ setIndex: 0, reps: 5, load: 95, RIR: 1, skipped: false }] }
										},
										{
											exerciseIndex: 1,
											exerciseId: deadlift.id,
											name: deadlift.name,
											targetMuscleGroup: deadlift.targetMuscleGroup,
											setType: 'Straight',
											repRangeStart: 5,
											repRangeEnd: 8,
											sets: { create: [{ setIndex: 0, reps: 5, load: 140, RIR: 1, skipped: false }] }
										},
										{
											exerciseIndex: 2,
											exerciseId: bench.id,
											name: bench.name,
											targetMuscleGroup: bench.targetMuscleGroup,
											setType: 'Straight',
											repRangeStart: 5,
											repRangeEnd: 8,
											sets: { create: [{ setIndex: 0, reps: 5, load: 75, RIR: 1, skipped: false }] }
										},
										{
											exerciseIndex: 3,
											exerciseId: curl.id,
											name: curl.name,
											targetMuscleGroup: curl.targetMuscleGroup,
											setType: 'Straight',
											repRangeStart: 8,
											repRangeEnd: 12,
											sets: { create: [{ setIndex: 0, reps: 10, load: 25, RIR: 1, skipped: false }] }
										}
									]
								}
							: undefined
				}
			});
		}

		// 10th workout (3 days ago): crosses 10th Workout Milestone + Curl PR
		const tenthAt = daysAgo(3);
		const tenthWorkout = await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: tenthAt,
				endedAt: new Date(tenthAt.getTime() + 1800000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: curl.id,
							name: curl.name,
							targetMuscleGroup: curl.targetMuscleGroup,
							setType: 'Straight',
							repRangeStart: 8,
							repRangeEnd: 12,
							sets: { create: [{ setIndex: 0, reps: 10, load: 30, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		// 11th workout (2 days ago): Bench + Deadlift PRs
		const eleventhAt = daysAgo(2);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: eleventhAt,
				endedAt: new Date(eleventhAt.getTime() + 1800000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: bench.id,
							name: bench.name,
							targetMuscleGroup: bench.targetMuscleGroup,
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 8,
							sets: { create: [{ setIndex: 0, reps: 5, load: 80, RIR: 1, skipped: false }] }
						},
						{
							exerciseIndex: 1,
							exerciseId: deadlift.id,
							name: deadlift.name,
							targetMuscleGroup: deadlift.targetMuscleGroup,
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 8,
							sets: { create: [{ setIndex: 0, reps: 5, load: 150, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		// 12th workout (yesterday): Back squat sets combined PRs (1RM + Weight + Set Volume + Session Volume)
		const twelfthAt = daysAgo(1);
		await prisma.workout.create({
			data: {
				userId,
				userBodyweight: 80,
				startedAt: twelfthAt,
				endedAt: new Date(twelfthAt.getTime() + 1800000),
				workoutExercises: {
					create: [
						{
							exerciseIndex: 0,
							exerciseId: squat.id,
							name: squat.name,
							targetMuscleGroup: squat.targetMuscleGroup,
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 8,
							sets: { create: [{ setIndex: 0, reps: 5, load: 100, RIR: 1, skipped: false }] }
						}
					]
				}
			}
		});

		await page.goto('/dashboard');
		const section = page.getByTestId('personal-records-section');
		await expect(section).toBeVisible();
		await expect(section).toContainText('Personal records · past 7 days');

		// 4 exercises × 4 PRs each (1RM, Weight, Set Volume, Session Volume) + 1 Workout Milestone = 17 records across 5 rows
		await expect(page.getByTestId('personal-records-count')).toHaveText('17');
		// Collapsed to 3 rows by default so Active mesocycle block stays visible on 390px phone
		const rows = page.getByTestId('personal-record-row');
		await expect(rows).toHaveCount(3);
		await expect(rows.first()).toContainText('PR 1RM · Weight · Set Volume · Session Volume');
		await expect(rows.first()).toContainText('Back squat');

		const toggle = page.getByTestId('personal-records-toggle');
		await expect(toggle).toHaveText('Show all 17 records');
		await toggle.click();
		await expect(rows).toHaveCount(5);
		await expect(toggle).toHaveText('Show less');

		// Milestone row has no delta pill and links to the 10th workout
		const milestoneRow = rows.filter({ hasText: 'Workout Milestone' });
		await expect(milestoneRow).toContainText('10th workout completed');
		await expect(milestoneRow.getByTestId('personal-record-delta')).toHaveCount(0);

		// Tapping milestone navigates to that workout's page
		await milestoneRow.click();
		await expect(page).toHaveURL(new RegExp(`/workouts/${tenthWorkout.id}$`));

		// Back on dashboard: cached rows appear immediately even while tRPC response is held
		const held = await holdFirstResponse(page, /\/trpc\/stats\.personalRecords/);
		await page.goto('/dashboard');
		await held.seen;
		await expect(page.getByTestId('personal-record-row')).toHaveCount(3);
		await held.release();

		// Tapping Back squat PR row opens /stats?exercise=Back+squat and loads Back squat stats
		await page.getByTestId('personal-record-row').first().click();
		await expect(page).toHaveURL(/\/stats\?exercise=Back(\+|%20)squat/);
		await expect(page.getByRole('combobox')).toContainText('Back squat');
	});

	test('an older answer arriving late never replaces the newer one, on screen or in the saved copy', async ({
		page,
		userData
	}) => {
		const userId = userData.userId;
		await createExercises(userId, ['Back squat']);
		const squat = await prisma.exercise.findFirstOrThrow({ where: { userId, name: 'Back squat' } });
		// Noon today, or now if that's earlier: the queued workout starts before it, and the server refuses a start
		// more than an hour past its own clock
		const noon = new Date();
		noon.setHours(12, 0, 0, 0);
		const frozenAt = new Date(Math.min(noon.getTime(), Date.now()));
		await page.clock.setFixedTime(frozenAt);

		const squatWorkout = (startedAt: Date, load: number) =>
			prisma.workout.create({
				data: {
					userId,
					userBodyweight: 80,
					startedAt,
					endedAt: new Date(startedAt.getTime() + 1800000),
					workoutExercises: {
						create: [
							{
								exerciseIndex: 0,
								exerciseId: squat.id,
								name: squat.name,
								targetMuscleGroup: squat.targetMuscleGroup,
								setType: 'Straight',
								repRangeStart: 5,
								repRangeEnd: 8,
								sets: { create: [{ setIndex: 0, reps: 5, load, RIR: 1, skipped: false }] }
							}
						]
					}
				}
			});
		const daysAgo = (n: number) => {
			const d = new Date(frozenAt);
			d.setDate(d.getDate() - n);
			return d;
		};
		// In the database: 100 kg a month ago, then a 105 kg PR 2 days ago. The older answer is therefore
		// 4 records (1RM, Weight, Set Volume, Session Volume) on 1 row
		await squatWorkout(daysAgo(30), 100);
		await squatWorkout(daysAgo(2), 105);

		// The newer record waits in the phone's outbox (not in the database: otherwise both answers would be
		// the same and the test couldn't tell old from new): 120 kg three hours before then. Once it is
		// sent, the newer answer is 8 records on 2 rows
		const startedAt = new Date(frozenAt.getTime() - 3 * 3600000).toISOString();
		const clientId = createId();
		const queued = {
			clientId,
			userId,
			queuedAt: startedAt,
			label: 'Morning workout',
			state: 'waiting',
			attempts: 0,
			lastAttemptAt: null,
			lastError: null,
			request: {
				clientId,
				timeZone: 'UTC',
				workoutData: {
					startedAt,
					endedAt: new Date(frozenAt.getTime() - 2 * 3600000).toISOString(),
					routineName: null,
					userBodyweight: 80,
					countsForProgression: true
				},
				workoutExercises: [
					{
						name: squat.name,
						targetMuscleGroup: squat.targetMuscleGroup,
						customMuscleGroup: null,
						bodyweightFraction: null,
						setType: 'Straight',
						repRangeStart: 5,
						repRangeEnd: 8,
						weightUnit: 'KG',
						exerciseIndex: 0
					}
				],
				workoutExercisesSets: [[{ setIndex: 0, reps: 5, load: 120, RIR: 1, skipped: false }]],
				workoutExercisesMiniSets: [[[]]]
			}
		};
		await page.addInitScript((value) => {
			// Once: a reload must not put it back
			if (!sessionStorage.getItem('seededOutbox')) {
				localStorage.setItem('workoutOutbox:v1', JSON.stringify([value]));
				sessionStorage.setItem('seededOutbox', 'yes');
			}
		}, queued);

		// The first records request reaches the server first (older answer) and is held. The queued workout's
		// save waits until then, so the second refresh can only start after the first is in flight
		const recordsUrl = /\/trpc\/stats\.personalRecords/;
		const held = await holdFirstResponse(page, recordsUrl);
		await page.route(/\/trpc\/workouts\.create/, async (route) => {
			await held.seen;
			await route.continue();
		});

		try {
			await page.goto('/dashboard');
			// The save finished, its refresh answered at once: the newer answer is on screen while the older is held
			await expect(page.getByTestId('personal-records-count')).toHaveText('8');

			const oldFinished = page.waitForEvent('requestfinished', (request) => recordsUrl.test(request.url()));
			held.release();
			await oldFinished;
			// Let the page draw twice so the older answer has been handled
			await page.evaluate(
				() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
			);

			// Still the newer answer (the older one would show 4 records and save 1 row). The key must match
			// src/routes/dashboard/personalRecordsCache.ts
			await expect(page.getByTestId('personal-records-count')).toHaveText('8');
			const saved = await page.evaluate(
				(key) => JSON.parse(localStorage.getItem(key) ?? 'null'),
				`personalRecords:${userId}`
			);
			expect(saved.rows).toHaveLength(2);
		} finally {
			held.release();
		}
	});
});
