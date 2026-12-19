import { test, expect } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import { profileDates } from '../support/profileDates';

const prisma = new PrismaClient();

// Pacific time (UTC-8 in winter, UTC-7 in summer): an evening there is already the next day in UTC, where CI runs
test.use({ timezoneId: 'America/Los_Angeles' });

// Computed relative to the real clock so seeded workouts stay inside src/routes/profile/+page.server.ts's 372-day window
const DATES = profileDates();

async function seedWorkout(userId: string, startedAt: Date) {
	return prisma.workout.create({
		data: { userId, userBodyweight: 80, startedAt, endedAt: new Date(startedAt.getTime() + 45 * 60000) }
	});
}

const cell = (page: import('@playwright/test').Page, day: string) => page.getByLabel(day, { exact: true });
const tile = (page: import('@playwright/test').Page, name: string) =>
	page.getByTestId('profile-totals').getByRole('listitem').filter({ hasText: name });

test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: DATES.now });
});

test('the activity graph puts a workout on its own day, also seen late in the evening west of UTC', async ({
	page,
	userData
}) => {
	// Mid-day in Los Angeles on today's local day: seen at 8/9 pm there, UTC says it is already tomorrow
	await seedWorkout(userData.userId, DATES.sameDayMorning);
	// Late evening in Los Angeles on yesterday's local day (already the next day in UTC)
	await seedWorkout(userData.userId, DATES.prevDayEvening);
	await page.goto('/profile');

	await cell(page, DATES.today.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.today.popoverDate}`)).toBeVisible();
	await page.keyboard.press('Escape');
	await cell(page, DATES.yesterday.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.yesterday.popoverDate}`)).toBeVisible();
	await page.keyboard.press('Escape');
	// An earlier day in the grid with no workout
	await cell(page, DATES.twoDaysAgo.cellLabel).click();
	await expect(page.getByText(`No workouts on ${DATES.twoDaysAgo.popoverDate}`)).toBeVisible();
});

test('the activity graph reaches its first week: the oldest cells show their workouts', async ({ page, userData }) => {
	// The grid starts on the Sunday of the week 364 days back: noon in Los Angeles on that first cell
	// is 365 to 371 days before today (a 365-day fetch left it out; the 372-day window keeps it)
	await seedWorkout(userData.userId, DATES.oldestCellWorkout);
	await page.goto('/profile');

	await cell(page, DATES.oldestCell.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.oldestCell.popoverDate}`)).toBeVisible();
});

test('the activity graph cells are single buttons, and the Sets count leaves out skipped sets', async ({
	page,
	userData
}) => {
	const workout = await seedWorkout(userData.userId, DATES.sameDayMorning);
	await prisma.workoutExercise.create({
		data: {
			workoutId: workout.id,
			exerciseIndex: 0,
			name: 'Bench press',
			targetMuscleGroup: 'Chest',
			setType: 'Straight',
			repRangeStart: 5,
			repRangeEnd: 10,
			sets: {
				create: [
					{ setIndex: 0, reps: 8, load: 60, RIR: 2, skipped: false },
					{ setIndex: 1, reps: 8, load: 60, RIR: 2, skipped: false },
					{ setIndex: 2, reps: 8, load: 60, RIR: 2, skipped: true }
				]
			}
		}
	});
	await page.goto('/profile');
	await expect(cell(page, DATES.today.cellLabel)).toBeVisible();

	// A button inside a button is invalid HTML: none of the cells is one
	await expect(page.locator('button button')).toHaveCount(0);
	await expect(page.locator(`button[aria-label="${DATES.today.cellLabel}"]`)).toHaveCount(1);

	// Two done sets of 8: the skipped one isn't counted
	await expect(tile(page, 'Total reps')).toHaveText(/^\s*Total reps\s*16\s*$/);
});

const graph = (page: import('@playwright/test').Page) =>
	page.getByRole('region', { name: 'Workout graph, scrolls sideways' });

test('the activity graph opens on the newest weeks on a phone, and only the graph scrolls sideways', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/profile');

	await expect(graph(page)).toBeVisible();
	await expect(cell(page, DATES.today.cellLabel)).toBeInViewport();
	// Scrolled to the newest end, with older weeks behind it
	await expect
		.poll(() => graph(page).evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
		.toBeLessThanOrEqual(2);
	expect(await graph(page).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the Earlier weeks and Later weeks buttons move the activity graph', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	// No smooth scrolling, so the position can be read once it has moved
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/profile');

	const earlier = page.getByRole('button', { name: 'Earlier weeks' });
	const later = page.getByRole('button', { name: 'Later weeks' });
	const scrollLeft = () => graph(page).evaluate((el) => el.scrollLeft);
	// At the newest end there is nothing later
	await expect(later).toHaveAttribute('aria-disabled', 'true');
	const newest = await scrollLeft();

	await earlier.click();
	await expect.poll(scrollLeft).toBeLessThan(newest - 100);
	await expect(later).toHaveAttribute('aria-disabled', 'false');
	await later.click();
	await expect.poll(scrollLeft).toBeGreaterThan(newest - 2);
	await expect(later).toHaveAttribute('aria-disabled', 'true');
});

test('the activity graph stays on the newest weeks when the screen narrows', async ({ page }) => {
	// A phone turned from landscape to portrait: no scroll happens, so the graph has to notice the new width itself
	await page.setViewportSize({ width: 844, height: 390 });
	await page.goto('/profile');
	await expect(graph(page)).toBeVisible();

	await page.setViewportSize({ width: 390, height: 844 });
	await expect(cell(page, DATES.today.cellLabel)).toBeInViewport();
	await expect
		.poll(() => graph(page).evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
		.toBeLessThanOrEqual(2);
	await expect(page.getByRole('button', { name: 'Later weeks' })).toHaveAttribute('aria-disabled', 'true');
});

// Records: noon in Los Angeles this many local days before the test's today
const daysBefore = (days: number) => new Date(DATES.sameDayMorning.getTime() - days * 86400000 + 2 * 3600000);
const recordDay = (date: Date) =>
	date.toLocaleDateString('en-US', {
		timeZone: 'America/Los_Angeles',
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	});

type SeedSet = { reps?: number; load?: number; timeSeconds?: number; distanceMeters?: number };
async function logExercise(
	userId: string,
	at: Date,
	exercise: { id: string; name: string; targetMuscleGroup: import('@prisma/client').MuscleGroup },
	sets: SeedSet[]
) {
	const cardio = sets.some((set) => set.timeSeconds !== undefined);
	await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: at,
			endedAt: new Date(at.getTime() + 1800000),
			workoutExercises: {
				create: {
					exerciseIndex: 0,
					exerciseId: exercise.id,
					name: exercise.name,
					targetMuscleGroup: exercise.targetMuscleGroup,
					setType: cardio ? 'V2' : 'Straight',
					repRangeStart: cardio ? 1 : 5,
					repRangeEnd: cardio ? 1 : 10,
					sets: {
						create: sets.map((set, setIndex) => ({
							setIndex,
							reps: set.reps ?? 0,
							load: set.load ?? 0,
							RIR: 0,
							skipped: false,
							timeSeconds: set.timeSeconds,
							distanceMeters: set.distanceMeters
						}))
					}
				}
			}
		}
	});
}

test("the records: totals, milestone shelf, trophy line and each exercise's medals by muscle group", async ({
	page,
	userData
}) => {
	const { userId } = userData;
	const [bench, squat, run] = await Promise.all([
		prisma.exercise.create({ data: { userId, name: 'Bench press', targetMuscleGroup: 'Chest' } }),
		prisma.exercise.create({ data: { userId, name: 'Back squat', targetMuscleGroup: 'Quads', archived: true } }),
		prisma.exercise.create({
			data: { userId, name: 'Run', targetMuscleGroup: 'Cardio', measure: 'DistanceTime', distanceUnit: 'KM' }
		})
	]);
	await logExercise(userId, daysBefore(20), bench, [{ reps: 5, load: 100 }]);
	await logExercise(userId, daysBefore(10), bench, [{ reps: 5, load: 110 }]);
	await logExercise(userId, daysBefore(15), squat, [{ reps: 5, load: 140 }]);
	await logExercise(userId, daysBefore(5), squat, [{ reps: 5, load: 150 }]);
	await logExercise(userId, daysBefore(12), run, [{ distanceMeters: 5000, timeSeconds: 1800 }]);
	await logExercise(userId, daysBefore(3), run, [{ distanceMeters: 6000, timeSeconds: 2000 }]);
	// Four empty workouts make ten: the first workout milestone
	for (const days of [30, 29, 28, 27]) await seedWorkout(userId, daysBefore(days));
	// Dated after the server's clock (a phone set ahead): counted nowhere, and no 200 kg bench medal
	await logExercise(userId, new Date(Date.now() + 2 * 3600000), bench, [{ reps: 5, load: 200 }]);

	await page.goto('/profile');

	// Totals: 10 workouts; 500 + 550 + 700 + 750 kg; 20 reps (a run has none)
	await expect(tile(page, 'Workouts')).toHaveText(/^\s*Workouts\s*10\s*$/);
	await expect(tile(page, 'Total volume')).toHaveText(/^\s*Total volume\s*2,500 kg\s*$/);
	await expect(tile(page, 'Total reps')).toHaveText(/^\s*Total reps\s*20\s*$/);

	const shelf = page.getByRole('region', { name: 'Milestones' });
	await expect(shelf.getByRole('link', { name: '10 workouts' })).toHaveAttribute('href', /^\/workouts\/.+/);
	await expect(shelf).toContainText('Next: 25 workouts · 15 to go');
	await expect(shelf).toContainText('Next: 10k kg · 7,500 kg to go');
	await expect(shelf).toContainText('Next: 1k reps · 980 to go');

	// Bench and squat hold 1RM, Weight, Set Volume and Session Volume (same reps: no Session Reps); the run Distance (a distance run's time isn't a record)
	await expect(page.getByTestId('profile-trophy')).toHaveText(
		`9 records across 3 exercises · latest ${recordDay(daysBefore(3))}`
	);

	// Newest first: the run (3 days ago), the squat (5), the bench (10)
	await expect(page.getByTestId('profile-record-group').getByRole('heading')).toHaveText(['Cardio', 'Quads', 'Chest']);
	const medal = (group: string, type: string) =>
		page.getByRole('region', { name: group }).getByRole('listitem').filter({ hasText: type });
	// A medal's type, value and day, one after another (the medal picture's "1" comes first)
	const reads = (...parts: string[]) =>
		new RegExp(parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*') + '$');
	await expect(medal('Chest', 'Weight')).toHaveText(reads('Weight', '110 kg', recordDay(daysBefore(10))));
	await expect(medal('Chest', 'Set Volume')).toHaveText(
		reads('Set Volume', '550 kg (110 kg × 5)', recordDay(daysBefore(10)))
	);
	await expect(medal('Chest', 'Session Reps')).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'Chest' }).getByRole('listitem')).toHaveCount(4);
	await expect(medal('Cardio', 'Distance')).toHaveText(reads('Distance', '6 km', recordDay(daysBefore(3))));
	await expect(page.getByRole('region', { name: 'Cardio' }).getByRole('listitem')).toHaveCount(1);
	await expect(page.getByRole('region', { name: 'Quads' }).getByText('Archived')).toBeVisible();
	await expect(page.getByRole('region', { name: 'Chest' }).getByText('Archived')).toHaveCount(0);

	// Fits a 320 px phone with no sideways scroll
	await page.setViewportSize({ width: 320, height: 640 });
	await expect(medal('Chest', 'Weight')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

	await page.getByRole('link', { name: 'Bench press' }).click();
	await expect(page).toHaveURL(/\/stats\?exercise=Bench(%20|\+)press$/);
});

test('no records yet says when they come, and a failed load offers Retry', async ({ page }) => {
	let failures = 1;
	await page.route('**/trpc/stats.profileRecords**', (route) =>
		failures-- > 0 ? route.fulfill({ status: 500, body: '{}' }) : route.fallback()
	);
	await page.goto('/profile');

	await expect(page.getByText("Couldn't load your records")).toBeVisible();
	// The graph still shows
	await expect(cell(page, DATES.today.cellLabel)).toBeVisible();
	await page.getByRole('button', { name: 'Retry' }).click();

	await expect(page.getByText('Your records will show here after your second workout of an exercise')).toBeVisible();
	await expect(tile(page, 'Workouts')).toHaveText(/^\s*Workouts\s*0\s*$/);
	await expect(page.getByRole('region', { name: 'Milestones' })).toContainText('Next: 10 workouts · 10 to go');
});
