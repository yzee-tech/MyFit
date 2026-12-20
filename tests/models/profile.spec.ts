import { test, expect } from '../fixtures';
import { createId } from '@paralleldrive/cuid2';
import { PrismaClient, type MuscleGroup } from '@prisma/client';
import { formatRecordDay, lifetimeVolumeInUnit } from '../../src/lib/utils/personalRecords';
import { KG_PER_LB } from '../../src/lib/utils/weightUnits';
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

async function seedExerciseWorkout(
	userId: string,
	startedAt: Date,
	exercise: { id: string; name: string; targetMuscleGroup: MuscleGroup; customMuscleGroup?: string | null },
	sets: { reps: number; load: number; skipped?: boolean }[],
	weightUnit: 'KG' | 'LB' = 'KG'
) {
	const workout = await seedWorkout(userId, startedAt);
	await prisma.workoutExercise.create({
		data: {
			workoutId: workout.id,
			exerciseIndex: 0,
			exerciseId: exercise.id,
			name: exercise.name,
			targetMuscleGroup: exercise.targetMuscleGroup,
			customMuscleGroup: exercise.customMuscleGroup ?? null,
			weightUnit,
			setType: 'Straight',
			repRangeStart: 5,
			repRangeEnd: 10,
			sets: {
				create: sets.map((set, setIndex) => ({
					setIndex,
					reps: set.reps,
					load: set.load,
					RIR: 2,
					skipped: set.skipped ?? false
				}))
			}
		}
	});
	return workout;
}

const cell = (page: import('@playwright/test').Page, day: string) => page.getByLabel(day, { exact: true });

test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: DATES.now });
});

test('the activity graph puts a workout on its own day, also seen late in the evening west of UTC', async ({
	page,
	userData
}) => {
	// Mid-day in Los Angeles on today's local day: seen at 8/9 pm there, UTC says it is already tomorrow
	await seedWorkout(userId(userData), DATES.sameDayMorning);
	// Late evening in Los Angeles on yesterday's local day (already the next day in UTC)
	await seedWorkout(userId(userData), DATES.prevDayEvening);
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

function userId(userData: { userId: string }) {
	return userData.userId;
}

test('the activity graph reaches its first week: the oldest cells show their workouts', async ({ page, userData }) => {
	// The grid starts on the Sunday of the week 364 days back: noon in Los Angeles on that first cell
	// is 365 to 371 days before today (a 365-day fetch left it out; the 372-day window keeps it)
	await seedWorkout(userData.userId, DATES.oldestCellWorkout);
	await page.goto('/profile');

	await cell(page, DATES.oldestCell.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.oldestCell.popoverDate}`)).toBeVisible();
});

test('the activity graph cells are single buttons, summary totals leave out skipped sets, and empty records explain how medals are earned', async ({
	page,
	userData
}) => {
	const bench = await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Bench press', targetMuscleGroup: 'Chest' }
	});
	await seedExerciseWorkout(userData.userId, DATES.sameDayMorning, bench, [
		{ reps: 8, load: 60 },
		{ reps: 8, load: 60 },
		{ reps: 8, load: 60, skipped: true }
	]);
	await page.goto('/profile');
	await expect(cell(page, DATES.today.cellLabel)).toBeVisible();

	// A button inside a button is invalid HTML: none of the cells is one
	await expect(page.locator('button button')).toHaveCount(0);
	await expect(page.locator(`button[aria-label="${DATES.today.cellLabel}"]`)).toHaveCount(1);

	await expect(page.getByTestId('profile-total-workouts')).toContainText('1');
	await expect(page.getByTestId('profile-total-volume')).toContainText('960 kg');
	await expect(page.getByTestId('profile-total-reps')).toContainText('16');

	const milestones = page.getByTestId('profile-milestones');
	await expect(milestones.locator('a')).toHaveCount(0);
	await expect(page.getByTestId('profile-milestone-workouts')).toContainText('None yet');
	await expect(page.getByTestId('profile-milestone-workouts')).toContainText('Next: 10');
	await expect(page.getByTestId('profile-milestone-volume')).toContainText('Next: 10k kg');
	await expect(page.getByTestId('profile-milestone-reps')).toContainText('Next: 1k');

	const empty = page.getByTestId('profile-records-empty');
	await expect(empty).toBeVisible();
	await expect(empty).toContainText('Beat an earlier best on an exercise to earn your first medal.');
});

test('populated records use home LB unit, LA calendar days, latest-only milestones, collapsible muscle groups, archived Stats links, and fit a narrow phone', async ({
	page,
	userData
}) => {
	await prisma.userSettings.upsert({
		where: { userId: userData.userId },
		create: { userId: userData.userId, homeWeightUnit: 'LB' },
		update: { homeWeightUnit: 'LB' }
	});

	const longName = 'Superlongunbrokenshoulderpressexercisenamethatwraps';
	const [bench, archivedRow, longShoulder] = await Promise.all([
		prisma.exercise.create({
			data: { userId: userData.userId, name: 'Bench press', targetMuscleGroup: 'Chest' }
		}),
		prisma.exercise.create({
			data: {
				userId: userData.userId,
				name: 'Old T-bar row',
				targetMuscleGroup: 'Lats',
				archived: true
			}
		}),
		prisma.exercise.create({
			data: { userId: userData.userId, name: longName, targetMuscleGroup: 'FrontDelts' }
		})
	]);

	// Morning anchor (10am PST / 11am PDT in LA): subtracting whole 24h multiples stays strictly earlier and
	// never crosses local midnight across DST changes
	const morningDaysAgo = (daysBack: number) => new Date(DATES.sameDayMorning.getTime() - daysBack * 86_400_000);
	const lb = (pounds: number) => pounds * KG_PER_LB;

	const entries: {
		at: Date;
		exercise: typeof bench;
		sets: { reps: number; load: number }[];
	}[] = [
		{ at: morningDaysAgo(10), exercise: bench, sets: [{ reps: 5, load: lb(100) }] },
		{ at: morningDaysAgo(9), exercise: archivedRow, sets: [{ reps: 5, load: lb(100) }] },
		{ at: morningDaysAgo(8), exercise: longShoulder, sets: [{ reps: 5, load: lb(90) }] },
		{ at: morningDaysAgo(7), exercise: bench, sets: [{ reps: 5, load: lb(100) }] },
		{ at: morningDaysAgo(6), exercise: bench, sets: [{ reps: 5, load: lb(100) }] },
		{ at: morningDaysAgo(5), exercise: bench, sets: [{ reps: 5, load: lb(100) }] },
		{ at: morningDaysAgo(4), exercise: bench, sets: [{ reps: 5, load: lb(100) }] },
		// Front delts improves 3 days ago
		{ at: morningDaysAgo(3), exercise: longShoulder, sets: [{ reps: 6, load: lb(110) }] },
		// Lats (archived) improves 2 days ago
		{ at: morningDaysAgo(2), exercise: archivedRow, sets: [{ reps: 6, load: lb(120) }] },
		// Chest improves late evening in LA on yesterday (already today in UTC) -> workout #10 reaches Workouts=10
		{ at: DATES.prevDayEvening, exercise: bench, sets: [{ reps: 6, load: lb(150) }] }
	];

	let expectedReps = 0;
	let expectedVolumeKg = 0;
	for (const entry of entries) {
		await seedExerciseWorkout(userData.userId, entry.at, entry.exercise, entry.sets, 'LB');
		for (const set of entry.sets) {
			expectedReps += set.reps;
			expectedVolumeKg += set.reps * set.load;
		}
	}
	const expectedVolumeLb = Math.round(lifetimeVolumeInUnit(expectedVolumeKg, 'LB')).toLocaleString('en-US');

	await page.setViewportSize({ width: 360, height: 800 });
	await page.goto('/profile');

	await expect(page.getByTestId('profile-total-workouts')).toContainText('10');
	await expect(page.getByTestId('profile-total-volume')).toContainText(`${expectedVolumeLb} lb`);
	await expect(page.getByTestId('profile-total-reps')).toContainText(String(expectedReps));

	// Compact latest-only milestones: Workouts earned 10 (no link), Next: 25; Volume in lb
	const milestones = page.getByTestId('profile-milestones');
	await expect(milestones.locator('a')).toHaveCount(0);
	await expect(page.getByTestId('profile-milestone-workouts')).toContainText('10');
	await expect(page.getByTestId('profile-milestone-workouts')).toContainText('Next: 25');
	await expect(page.getByTestId('profile-milestone-volume')).toContainText('Next: 10k lb');

	// Groups render open by default, sorted newest first: Chest -> Lats -> Front delts
	const groups = page.getByTestId('profile-records-group');
	await expect(groups).toHaveCount(3);
	await expect(groups.nth(0)).toHaveAttribute('data-group', 'Chest');
	await expect(groups.nth(1)).toHaveAttribute('data-group', 'Lats');
	await expect(groups.nth(2)).toHaveAttribute('data-group', 'Front delts');

	const expectedChestDay = formatRecordDay(DATES.yesterday.isoDay);
	const expectedBackDay = formatRecordDay(DATES.twoDaysAgo.isoDay);
	await expect(page.getByTestId('profile-records-summary')).toContainText(`3 exercises`);
	await expect(page.getByTestId('profile-records-summary')).toContainText(`Latest medal ${expectedChestDay}`);

	// LA local calendar day on Bench press (yesterday in LA, not today's UTC date) and LB units with no delta/prev
	const chestGroup = groups.nth(0);
	await expect(chestGroup).toContainText('150 lb');
	await expect(chestGroup).toContainText(expectedChestDay);
	await expect(chestGroup).not.toContainText('prev best');
	await expect(chestGroup).not.toContainText('+');

	// Narrow phone fits cleanly with no horizontal overflow despite the unbroken long exercise name
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

	// Collapsing and expanding individual categories and Collapse all / Expand all
	const chestToggle = chestGroup.getByTestId('profile-records-group-toggle');
	await expect(chestToggle).toHaveAttribute('aria-expanded', 'true');
	await chestToggle.click();
	await expect(chestToggle).toHaveAttribute('aria-expanded', 'false');
	await expect(chestGroup.getByTestId('profile-record-exercise')).toHaveCount(0);

	const toggleAll = page.getByTestId('profile-records-toggle-all');
	await toggleAll.click();
	await expect(toggleAll).toHaveText('Expand all');
	await expect(page.getByTestId('profile-record-exercise')).toHaveCount(0);
	await toggleAll.click();
	await expect(toggleAll).toHaveText('Collapse all');
	await expect(page.getByTestId('profile-record-exercise')).toHaveCount(3);

	// Archived marker and link to /stats?exercise=...
	const backGroup = groups.nth(1);
	await expect(backGroup).toContainText(expectedBackDay);
	const archivedLink = backGroup.getByTestId('profile-record-exercise');
	await expect(archivedLink.getByTestId('profile-record-archived')).toHaveText('Archived');
	await archivedLink.click();

	await expect(page).toHaveURL(/\/stats\?exercise=Old(?:%20|\+)T-bar(?:%20|\+)row/);
	await expect(page.getByRole('tab', { name: 'Exercises' })).toHaveAttribute('data-state', 'active');
	await expect(page.getByRole('heading', { name: 'Old T-bar row', level: 3 })).toBeVisible();
	await expect(page.getByText('Estimated 1RM')).toBeVisible();
});

test('records loading errors leave Profile info and the activity graph usable, and Retry recovers', async ({
	page,
	userData
}) => {
	await seedWorkout(userData.userId, DATES.sameDayMorning);

	let failNext = true;
	await page.route('**/trpc/stats.profileRecords*', async (route) => {
		if (failNext) {
			failNext = false;
			await route.abort('failed');
			return;
		}
		await route.continue();
	});

	await page.goto('/profile');

	await expect(page.getByRole('main')).toContainText(userData.userId);
	await expect(page.getByTestId('profile-records-error')).toBeVisible();
	await expect(page.getByTestId('profile-total-workouts')).toContainText('—');

	// Activity graph still works normally while records errored
	await cell(page, DATES.today.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.today.popoverDate}`)).toBeVisible();
	await page.keyboard.press('Escape');

	await page.getByTestId('profile-records-error').getByRole('button', { name: 'Retry' }).click();
	await expect(page.getByTestId('profile-records-error')).toBeHidden();
	await expect(page.getByTestId('profile-total-workouts')).toContainText('1');
	await expect(page.getByTestId('profile-records-empty')).toBeVisible();
});

test('future-dated workouts are left out of the activity graph, totals, milestones, and records', async ({
	page,
	userData
}) => {
	// Always relative to the real clock so the second workout is strictly after the server's clock
	const futureDates = profileDates(new Date(Date.now() + 3 * 86_400_000));
	const bench = await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Bench press', targetMuscleGroup: 'Chest' }
	});
	await seedExerciseWorkout(userData.userId, DATES.sameDayMorning, bench, [{ reps: 5, load: 100 }]);
	await seedExerciseWorkout(userData.userId, futureDates.sameDayMorning, bench, [{ reps: 5, load: 150 }]);

	await page.clock.setSystemTime(futureDates.now);
	await page.goto('/profile');

	await cell(page, futureDates.today.cellLabel).click();
	await expect(page.getByText(`No workouts on ${futureDates.today.popoverDate}`)).toBeVisible();

	await expect(page.getByTestId('profile-total-workouts')).toContainText('1');
	await expect(page.getByTestId('profile-total-volume')).toContainText('500 kg');
	await expect(page.getByTestId('profile-total-reps')).toContainText('5');
	await expect(page.getByTestId('profile-records-empty')).toBeVisible();
});

test('sending a queued workout while Profile is open updates both the tiles and the activity graph without a reload', async ({
	page,
	userData
}) => {
	await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Dumbbell press', targetMuscleGroup: 'Chest' }
	});
	await page.goto('/profile');

	await expect(page.getByTestId('profile-total-workouts')).toContainText('0');
	await cell(page, DATES.today.cellLabel).click();
	await expect(page.getByText(`No workouts on ${DATES.today.popoverDate}`)).toBeVisible();
	await page.keyboard.press('Escape');

	const clientId = createId();
	const startedAt = DATES.sameDayMorning.toISOString();
	const endedAt = new Date(DATES.sameDayMorning.getTime() + 45 * 60_000).toISOString();
	await page.evaluate(
		({ entry }) => {
			localStorage.setItem('workoutOutbox:v1', JSON.stringify([entry]));
			window.dispatchEvent(new StorageEvent('storage', { key: 'workoutOutbox:v1' }));
		},
		{
			entry: {
				clientId,
				userId: userData.userId,
				queuedAt: startedAt,
				label: 'Morning workout',
				state: 'waiting',
				attempts: 0,
				lastAttemptAt: null,
				lastError: null,
				request: {
					clientId,
					timeZone: 'America/Los_Angeles',
					workoutData: {
						startedAt,
						endedAt,
						routineName: null,
						userBodyweight: 80,
						countsForProgression: true
					},
					workoutExercises: [
						{
							name: 'Dumbbell press',
							targetMuscleGroup: 'Chest',
							customMuscleGroup: null,
							bodyweightFraction: null,
							setType: 'Straight',
							repRangeStart: 8,
							repRangeEnd: 12,
							weightUnit: 'KG',
							exerciseIndex: 0
						}
					],
					workoutExercisesSets: [[{ setIndex: 0, reps: 10, load: 30, RIR: 2, skipped: false }]],
					workoutExercisesMiniSets: [[[]]]
				}
			}
		}
	);

	await page.getByRole('button', { name: 'Send now' }).click();

	await expect(page.getByTestId('profile-total-workouts')).toContainText('1');
	await expect(page.getByTestId('profile-total-volume')).toContainText('300 kg');
	await expect(page.getByTestId('profile-total-reps')).toContainText('10');

	// Without reloading, the activity graph agrees with the tiles
	await cell(page, DATES.today.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.today.popoverDate}`)).toBeVisible();
});

test('refreshing records after a queued workout keeps loaded tiles and records on screen through delay, failed refresh, and Retry', async ({
	page,
	userData
}) => {
	const [bench] = await Promise.all([
		prisma.exercise.create({
			data: { userId: userData.userId, name: 'Bench press', targetMuscleGroup: 'Chest' }
		}),
		prisma.exercise.create({
			data: { userId: userData.userId, name: 'Dumbbell press', targetMuscleGroup: 'Chest' }
		})
	]);
	// Two past workouts strictly before DATES.now -> 2 workouts, 1,120 kg, 16 reps, Bench press 80 kg medal
	await seedExerciseWorkout(userData.userId, DATES.prevDayEvening, bench, [{ reps: 8, load: 60 }]);
	await seedExerciseWorkout(userData.userId, new Date(DATES.sameDayMorning.getTime() - 2 * 3_600_000), bench, [
		{ reps: 8, load: 80 }
	]);

	await page.goto('/profile');

	await expect(page.getByTestId('profile-total-workouts')).toContainText('2');
	await expect(page.getByTestId('profile-total-volume')).toContainText('1,120 kg');
	await expect(page.getByTestId('profile-total-reps')).toContainText('16');
	await expect(page.getByTestId('profile-record-exercise')).toContainText('Bench press');
	await expect(page.getByTestId('profile-record-exercise')).toContainText('80 kg');

	// Intercept only the background refresh (delay then fail) and the subsequent Retry (succeed)
	let callCount = 0;
	let markRefreshStarted!: () => void;
	let releaseRefresh!: () => void;
	const refreshStarted = new Promise<void>((resolve) => {
		markRefreshStarted = resolve;
	});
	const refreshGate = new Promise<void>((resolve) => {
		releaseRefresh = resolve;
	});

	await page.route('**/trpc/stats.profileRecords*', async (route) => {
		callCount++;
		if (callCount === 1) {
			markRefreshStarted();
			await refreshGate;
			await route.abort('failed');
			return;
		}
		await route.continue();
	});

	const clientId = createId();
	const startedAt = DATES.sameDayMorning.toISOString();
	const endedAt = new Date(DATES.sameDayMorning.getTime() + 45 * 60_000).toISOString();
	await page.evaluate(
		({ entry }) => {
			localStorage.setItem('workoutOutbox:v1', JSON.stringify([entry]));
			window.dispatchEvent(new StorageEvent('storage', { key: 'workoutOutbox:v1' }));
		},
		{
			entry: {
				clientId,
				userId: userData.userId,
				queuedAt: startedAt,
				label: 'Morning workout',
				state: 'waiting',
				attempts: 0,
				lastAttemptAt: null,
				lastError: null,
				request: {
					clientId,
					timeZone: 'America/Los_Angeles',
					workoutData: {
						startedAt,
						endedAt,
						routineName: null,
						userBodyweight: 80,
						countsForProgression: true
					},
					workoutExercises: [
						{
							name: 'Dumbbell press',
							targetMuscleGroup: 'Chest',
							customMuscleGroup: null,
							bodyweightFraction: null,
							setType: 'Straight',
							repRangeStart: 8,
							repRangeEnd: 12,
							weightUnit: 'KG',
							exerciseIndex: 0
						}
					],
					workoutExercisesSets: [[{ setIndex: 0, reps: 10, load: 30, RIR: 2, skipped: false }]],
					workoutExercisesMiniSets: [[[]]]
				}
			}
		}
	);

	await page.getByRole('button', { name: 'Send now' }).click();
	await refreshStarted;

	// During the delayed refresh, loaded tiles and records stay visible (no skeleton flash)
	await expect(page.getByTestId('profile-records-loading')).toHaveCount(0);
	await expect(page.getByTestId('profile-total-workouts')).toContainText('2');
	await expect(page.getByTestId('profile-total-volume')).toContainText('1,120 kg');
	await expect(page.getByTestId('profile-record-exercise')).toContainText('Bench press');

	// Release the refresh so it fails: keep loaded snapshot and show compact stale notice with Retry
	releaseRefresh();
	const staleBanner = page.getByTestId('profile-records-stale');
	await expect(staleBanner).toBeVisible();
	await expect(staleBanner).toContainText('may be out of date');
	await expect(page.getByTestId('profile-records-error')).toHaveCount(0);
	await expect(page.getByTestId('profile-total-workouts')).toContainText('2');
	await expect(page.getByTestId('profile-total-volume')).toContainText('1,120 kg');
	await expect(page.getByTestId('profile-record-exercise')).toContainText('Bench press');

	// Clicking Retry recovers and updates the snapshot with the newly saved workout
	await staleBanner.getByRole('button', { name: 'Retry' }).click();
	await expect(staleBanner).toBeHidden();
	await expect(page.getByTestId('profile-total-workouts')).toContainText('3');
	await expect(page.getByTestId('profile-total-volume')).toContainText('1,420 kg');
	await expect(page.getByTestId('profile-total-reps')).toContainText('26');
});

test('a custom muscle group named "constructor" starts open by default and collapses cleanly', async ({
	page,
	userData
}) => {
	const customExercise = await prisma.exercise.create({
		data: {
			userId: userData.userId,
			name: 'Constructor curl',
			targetMuscleGroup: 'Custom',
			customMuscleGroup: 'constructor'
		}
	});
	await seedExerciseWorkout(userData.userId, DATES.prevDayEvening, customExercise, [{ reps: 8, load: 20 }]);
	await seedExerciseWorkout(userData.userId, DATES.sameDayMorning, customExercise, [{ reps: 8, load: 25 }]);

	await page.goto('/profile');

	const group = page.locator('[data-testid="profile-records-group"][data-group="constructor"]');
	const toggle = group.getByTestId('profile-records-group-toggle');
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(group.getByTestId('profile-record-exercise')).toContainText('Constructor curl');

	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(group.getByTestId('profile-record-exercise')).toHaveCount(0);

	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(group.getByTestId('profile-record-exercise')).toContainText('Constructor curl');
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
