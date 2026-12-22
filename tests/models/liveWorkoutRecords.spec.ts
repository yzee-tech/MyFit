import { test, expect, type Page } from '../fixtures';
import { PrismaClient, type MuscleGroup } from '@prisma/client';
import { createId } from '@paralleldrive/cuid2';
import { createExercises, pickRoutine, quickAdd } from './commonFunctions';

const prisma = new PrismaClient();
const RECORD_BESTS_RE = /\/trpc\/workouts\.recordBests/;
const CREATE_RE = /\/trpc\/workouts\.create/;
const OUTBOX_KEY = 'workoutOutbox:v1';

async function seedPriorWorkout(
	userId: string,
	startedAt: Date,
	entries: Array<{
		exerciseId: string;
		name: string;
		targetMuscleGroup?: MuscleGroup;
		setType?: 'Straight' | 'Drop';
		sets: Array<{ reps: number; load: number; RIR?: number; skipped?: boolean }>;
	}>
) {
	return prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt,
			endedAt: new Date(startedAt.getTime() + 1800_000),
			workoutExercises: {
				create: entries.map((entry, exerciseIndex) => ({
					exerciseIndex,
					exerciseId: entry.exerciseId,
					name: entry.name,
					targetMuscleGroup: entry.targetMuscleGroup ?? 'Chest',
					setType: entry.setType ?? 'Straight',
					repRangeStart: 5,
					repRangeEnd: 10,
					weightUnit: 'KG',
					sets: {
						create: entry.sets.map((s, setIndex) => ({
							setIndex,
							reps: s.reps,
							load: s.load,
							RIR: s.RIR ?? 1,
							skipped: s.skipped ?? false
						}))
					}
				}))
			}
		}
	});
}

async function startBlankWorkout(page: Page) {
	await page.goto('/workouts/manage/start');
	await page.getByPlaceholder('Type here').fill('80');
	if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) {
		await pickRoutine(page, 'Blank workout');
	}
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
}

function daysAgo(days: number, hour = 10) {
	const d = new Date();
	d.setDate(d.getDate() - days);
	d.setHours(hour, 0, 0, 0);
	return d;
}

const escId = (name: string) => name.replace(/ /g, '\\ ');

async function fillAndTickSet(page: Page, name: string, setNum: number, load: string, reps: string, rir = '1') {
	const id = escId(name);
	await page.locator(`[id="${id}-set-${setNum}-load"]`).fill(load);
	await page.locator(`[id="${id}-set-${setNum}-reps"]`).fill(reps);
	await page.locator(`[id="${id}-set-${setNum}-RIR"]`).fill(rir);
	await page.getByTestId(`${name}-set-${setNum}-action`).click();
	await expect(page.getByTestId(`${name}-set-${setNum}-action`)).toHaveAttribute('aria-checked', 'true');
}

async function waitForRecordBests(page: Page, trigger: () => Promise<unknown>) {
	const done = page.waitForResponse((res) => RECORD_BESTS_RE.test(res.url()) && res.status() === 200);
	await trigger();
	await done;
}

test('live tick, stronger set moves medal without repeat alert, reload persists without repeat alert, untick updates immediately', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Bench press', targetMuscleGroup: 'Chest' }]);
	const bench = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Bench press' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: bench.id, name: bench.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Bench press']));

	// Tick set 1 beating 100 kg -> set-1 medal, compact alert pill next to exercise name, header session medal
	await fillAndTickSet(page, 'Bench press', 1, '105', '5', '1');
	await expect(page.getByTestId('Bench press-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Bench press-session-medal')).toBeVisible();
	await expect(page.getByTestId('Bench press-pr-alert')).toBeVisible();
	await expect(page.getByTestId('pr-live-region')).toContainText('New record on Bench press');

	// Wait for transient alert pill to auto-hide before checking that stronger set does not repeat alert
	await expect(page.getByTestId('Bench press-pr-alert')).toHaveCount(0, { timeout: 7000 });

	// Add set 2 with a stronger load -> set medal moves to set 2, NO repeat alert for already-announced types
	await page.getByTestId('Bench press-add-set').click();
	await fillAndTickSet(page, 'Bench press', 2, '110', '5', '1');
	await expect(page.getByTestId('Bench press-set-2-medal')).toBeVisible();
	await expect(page.getByTestId('Bench press-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Bench press-pr-alert')).toHaveCount(0);

	// Reload keeps set 2 & session medals and does NOT re-fire alert
	await page.reload();
	await expect(page.getByTestId('Bench press-set-2-medal')).toBeVisible();
	await expect(page.getByTestId('Bench press-session-medal')).toBeVisible();
	await expect(page.getByTestId('Bench press-pr-alert')).toHaveCount(0);

	// Untick set 2 -> medal moves back to set 1; untick set 1 -> all medals disappear
	await page.getByTestId('Bench press-set-2-action').click();
	await expect(page.getByTestId('Bench press-set-2-medal')).toHaveCount(0);
	await expect(page.getByTestId('Bench press-set-1-medal')).toBeVisible();
	await page.getByTestId('Bench press-set-1-action').click();
	await expect(page.getByTestId('Bench press-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Bench press-session-medal')).toHaveCount(0);
});

test('unticked set & unticked mini-set ignored, Finish compact+peek summary, unchanged save payload, and Profile/Dashboard parity', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [
		{ name: 'Back squat', targetMuscleGroup: 'Quads' },
		{ name: 'Bicep curl', targetMuscleGroup: 'Biceps' }
	]);
	const squat = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Back squat' } });
	const curl = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Bicep curl' } });
	await seedPriorWorkout(userData.userId, daysAgo(4), [
		{ exerciseId: squat.id, name: squat.name, sets: [{ reps: 5, load: 100, RIR: 1 }] },
		{
			exerciseId: curl.id,
			name: curl.name,
			targetMuscleGroup: 'Biceps',
			setType: 'Drop',
			sets: [{ reps: 8, load: 20, RIR: 1 }]
		}
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Back squat']));
	await fillAndTickSet(page, 'Back squat', 1, '110', '5', '1');
	// Add populated BUT UNTICKED set 2 with huge load (200 kg) -> must NOT earn medal!
	await page.getByTestId('Back squat-add-set').click();
	await page.locator('[id="Back\\ squat-set-2-load"]').fill('200');
	await page.locator('[id="Back\\ squat-set-2-reps"]').fill('5');
	await page.locator('[id="Back\\ squat-set-2-RIR"]').fill('0');
	await expect(page.getByTestId('Back squat-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Back squat-set-2-medal')).toHaveCount(0);

	// Add curl (inherits Drop set type from prior workout), tick set 1 matching prior (no PR), add populated UNTICKED mini-set -> must stay quiet!
	await waitForRecordBests(page, () => quickAdd(page, ['Bicep curl']));
	await fillAndTickSet(page, 'Bicep curl', 1, '20', '8', '1');
	await page.getByLabel('add-mini-set-to-set-1-of-Bicep curl').click();
	await page.locator('[id="Bicep\\ curl-set-1-mini-set-1-load"]').fill('15');
	await page.locator('[id="Bicep\\ curl-set-1-mini-set-1-reps"]').fill('10');
	await page.locator('[id="Bicep\\ curl-set-1-mini-set-1-RIR"]').fill('0');
	// Curl's mini-set is unticked so curl must earn NO medals
	await expect(page.getByTestId('Bicep curl-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Bicep curl-session-medal')).toHaveCount(0);

	// Proceed to Finish (strip unticked set & unticked mini-set)
	await page.getByRole('button', { name: 'Next' }).click();
	await page.getByRole('button', { name: 'Remove and finish' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);

	// Compact + tap to peek summary shows Back squat 110 kg (NOT 200 kg) and NO Bicep curl
	const summary = page.getByTestId('finish-records-summary');
	await expect(summary).toBeVisible();
	await expect(summary).toContainText('new records in this workout');
	await expect(page.getByTestId('finish-records-list')).toHaveCount(0);
	await page.getByTestId('finish-records-toggle').click();
	const list = page.getByTestId('finish-records-list');
	await expect(list).toBeVisible();
	await expect(list).toContainText('Back squat');
	await expect(list).toContainText('110 kg');
	await expect(list).not.toContainText('200 kg');
	await expect(list).not.toContainText('Bicep curl');
	await expect(list).toContainText('Confirmed on Profile & Dashboard once saved.');

	// Intercept workouts.create request to confirm payload shape has no live-record metadata
	let createBody = '';
	await page.route(CREATE_RE, async (route) => {
		createBody = route.request().postData() ?? '';
		await route.continue();
	});
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForURL('/workouts');
	expect(createBody).not.toContain('liveRecordState');
	expect(createBody).not.toContain('announced');
	expect(createBody).not.toContain('baselines');

	// Verify Profile and Dashboard agree with live preview
	await page.goto('/profile');
	await expect(page.getByTestId('profile-records-section')).toContainText('Back squat');
	await expect(page.getByTestId('profile-records-section')).not.toContainText('Bicep curl');
	await expect(page.getByTestId('profile-records-section')).toContainText('110 kg');

	await page.goto('/dashboard');
	await expect(page.getByTestId('personal-records-section')).toContainText('Back squat');
	await expect(page.getByTestId('personal-records-section')).toContainText('110 kg');
	await expect(page.getByTestId('personal-records-section')).not.toContainText('Bicep curl');
});

test('queued earlier workout today refreshes live baseline automatically once workoutOutbox flushes', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Overhead press', targetMuscleGroup: 'FrontDelts' }]);
	const ohp = await prisma.exercise.findFirstOrThrow({
		where: { userId: userData.userId, name: 'Overhead press' }
	});
	await seedPriorWorkout(userData.userId, daysAgo(2), [
		{ exerciseId: ohp.id, name: ohp.name, targetMuscleGroup: 'FrontDelts', sets: [{ reps: 5, load: 50, RIR: 1 }] }
	]);

	// Queue an earlier-today workout (60 kg × 5) using today's local calendar day so midnight never shifts it
	const clientId = createId();
	const now = new Date();
	const earlierTodayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
	const earlierToday = earlierTodayDate.toISOString();
	const earlierEnded = new Date(Math.min(now.getTime(), earlierTodayDate.getTime() + 60_000)).toISOString();
	await page.addInitScript(
		({ key, entry }) => {
			if (!sessionStorage.getItem('seededPrOutbox')) {
				localStorage.setItem(key, JSON.stringify([entry]));
				sessionStorage.setItem('seededPrOutbox', 'yes');
			}
		},
		{
			key: OUTBOX_KEY,
			entry: {
				clientId,
				userId: userData.userId,
				queuedAt: earlierToday,
				label: 'Morning workout',
				state: 'waiting',
				attempts: 0,
				lastAttemptAt: null,
				lastError: null,
				request: {
					clientId,
					timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
					workoutData: {
						startedAt: earlierToday,
						endedAt: earlierEnded,
						routineName: null,
						userBodyweight: 80,
						countsForProgression: true
					},
					workoutExercises: [
						{
							name: 'Overhead press',
							targetMuscleGroup: 'FrontDelts',
							customMuscleGroup: null,
							bodyweightFraction: null,
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 10,
							weightUnit: 'KG',
							exerciseIndex: 0
						}
					],
					workoutExercisesSets: [[{ setIndex: 0, reps: 5, load: 60, RIR: 1, skipped: false }]],
					workoutExercisesMiniSets: [[[]]]
				}
			}
		}
	);

	// Block workouts.create so beforeStart leaves the queued 60 kg workout unsent while Workout #2 opens
	await page.route(CREATE_RE, (route) => route.abort('internetdisconnected'));
	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Overhead press']));

	// Unsent queued workout is not yet in server baseline: 55 kg beats yesterday's 50 kg
	await fillAndTickSet(page, 'Overhead press', 1, '55', '5', '1');
	await expect(page.getByTestId('Overhead press-set-1-medal')).toBeVisible();

	// Reconnect so workoutOutbox flushes 60 kg -> sentCount increments -> recordBests refreshes live!
	await page.unroute(CREATE_RE);
	const flushedCreate = page.waitForResponse((res) => CREATE_RE.test(res.url()) && res.status() === 200);
	const refreshedBests = page.waitForResponse((res) => RECORD_BESTS_RE.test(res.url()) && res.status() === 200);
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await flushedCreate;
	await refreshedBests;

	// 55 kg medal disappears immediately against the newly flushed 60 kg workout; 65 kg earns a medal
	// (without repeating the already-announced alert pill for Overhead press in this workout)!
	await expect(page.getByTestId('Overhead press-set-1-medal')).toHaveCount(0);
	await page.getByTestId('Overhead press-set-1-action').click();
	await fillAndTickSet(page, 'Overhead press', 1, '65', '5', '1');
	await expect(page.getByTestId('Overhead press-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Overhead press-pr-alert')).toHaveCount(0);
});

test('offline start stays quiet without errors and recovers live medals on reconnect', async ({
	page,
	context,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Deadlift', targetMuscleGroup: 'Hamstrings' }]);
	const dl = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Deadlift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: dl.id, name: dl.name, targetMuscleGroup: 'Hamstrings', sets: [{ reps: 5, load: 140, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await page.route(RECORD_BESTS_RE, (route) => route.abort('internetdisconnected'));
	await quickAdd(page, ['Deadlift']);
	await fillAndTickSet(page, 'Deadlift', 1, '150', '5', '1');
	// Offline / failed baseline fetch -> logging works with zero false medals or alerts
	await expect(page.getByTestId('Deadlift-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Deadlift-pr-alert')).toHaveCount(0);

	// Reconnect -> online event retries baseline fetch and medal/alert appear
	await page.unroute(RECORD_BESTS_RE);
	await context.setOffline(false);
	await waitForRecordBests(page, () => page.evaluate(() => window.dispatchEvent(new Event('online'))));
	await expect(page.getByTestId('Deadlift-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Deadlift-pr-alert')).toBeVisible();
});

test('past workout edit makes zero recordBests calls and shows no medals, alerts, or finish summary', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Row', targetMuscleGroup: 'Lats' }]);
	const row = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Row' } });
	await seedPriorWorkout(userData.userId, daysAgo(5), [
		{ exerciseId: row.id, name: row.name, targetMuscleGroup: 'Lats', sets: [{ reps: 8, load: 60, RIR: 1 }] }
	]);
	const latest = await seedPriorWorkout(userData.userId, daysAgo(2), [
		{ exerciseId: row.id, name: row.name, targetMuscleGroup: 'Lats', sets: [{ reps: 8, load: 65, RIR: 1 }] }
	]);

	let recordBestsCalls = 0;
	await page.route(RECORD_BESTS_RE, async (route) => {
		recordBestsCalls++;
		await route.continue();
	});

	await page.goto(`/workouts/${latest.id}`);
	await page.getByLabel('workout-options').click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises\?editing/);
	await page.getByTestId('Row-set-1-action').click();
	await page.locator('[id="Row-set-1-load"]').fill('300');
	await page.getByTestId('Row-set-1-action').click();
	await expect(page.getByTestId('Row-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Row-session-medal')).toHaveCount(0);
	await expect(page.getByTestId('Row-pr-alert')).toHaveCount(0);

	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);
	expect(recordBestsCalls).toBe(0);
});

test('delayed stale recordBests response after discard is ignored', async ({ page, userData }) => {
	await createExercises(userData.userId, [{ name: 'Incline press', targetMuscleGroup: 'Chest' }]);
	const inc = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Incline press' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: inc.id, name: inc.name, sets: [{ reps: 8, load: 60, RIR: 1 }] }
	]);

	let releaseFirst!: () => void;
	const firstHeld = new Promise<void>((resolve) => {
		releaseFirst = resolve;
	});
	let interceptedFirst = false;

	await page.route(RECORD_BESTS_RE, async (route) => {
		if (!interceptedFirst) {
			interceptedFirst = true;
			const response = await route.fetch();
			await firstHeld;
			await route.fulfill({ response });
			return;
		}
		await route.continue();
	});

	await startBlankWorkout(page);
	await quickAdd(page, ['Incline press']);
	await expect.poll(() => interceptedFirst).toBe(true);

	// Discard workout while baseline response is still in flight
	await page.getByRole('button', { name: 'Discard workout' }).click();
	await page.getByRole('button', { name: 'Yes, discard' }).click();
	await page.waitForURL('/workouts');

	// Release delayed response -> localStorage workoutRunes must remain cleared (no poisoned liveRecordState)
	releaseFirst();
	await page.waitForTimeout(300);
	const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('workoutRunes') ?? 'null'));
	expect(saved?.workoutData ?? null).toBeNull();
	expect(saved?.liveRecordState ?? null).toBeNull();
});

test('narrow-phone (320px & 390px) light and dark mode have no horizontal overflow with alert, medals, and finish peek', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [
		{ name: 'Barbell bench press with a longer name', targetMuscleGroup: 'Chest' }
	]);
	const bench = await prisma.exercise.findFirstOrThrow({
		where: { userId: userData.userId, name: 'Barbell bench press with a longer name' }
	});
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: bench.id, name: bench.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	for (const width of [320, 390]) {
		await page.setViewportSize({ width, height: 844 });
		await startBlankWorkout(page);
		await waitForRecordBests(page, () => quickAdd(page, [bench.name]));
		await fillAndTickSet(page, bench.name, 1, '110', '5', '1');
		await expect(page.getByTestId(`${bench.name}-set-1-medal`)).toBeVisible();
		await expect(page.getByTestId(`${bench.name}-session-medal`)).toBeVisible();
		await expect(page.getByTestId(`${bench.name}-pr-alert`)).toBeVisible();

		for (const dark of [false, true]) {
			await page.evaluate((isDark) => document.documentElement.classList.toggle('dark', isDark), dark);
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow, `exercises width=${width} dark=${dark}`).toBeLessThanOrEqual(0);
		}

		await page.getByRole('button', { name: 'Next' }).click();
		await page.waitForURL(/\/workouts\/manage\/overview/);
		await page.getByTestId('finish-records-toggle').click();
		await expect(page.getByTestId('finish-records-list')).toBeVisible();
		for (const dark of [false, true]) {
			await page.evaluate((isDark) => document.documentElement.classList.toggle('dark', isDark), dark);
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow, `overview width=${width} dark=${dark}`).toBeLessThanOrEqual(0);
		}

		// Clean up in-progress workout before next width iteration
		await page.evaluate(() => localStorage.removeItem('workoutRunes'));
	}
});
