import { test, expect, type Page } from '../fixtures';
import { PrismaClient, type DistanceUnit, type MuscleGroup } from '@prisma/client';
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
		sets: Array<{
			reps?: number;
			load?: number;
			RIR?: number;
			skipped?: boolean;
			timeSeconds?: number | null;
			distanceMeters?: number | null;
		}>;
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
							reps: s.reps ?? 0,
							load: s.load ?? 0,
							RIR: s.RIR ?? 0,
							skipped: s.skipped ?? false,
							timeSeconds: s.timeSeconds ?? null,
							distanceMeters: s.distanceMeters ?? null
						}))
					}
				}))
			}
		}
	});
}

async function seedCardioExercise(userId: string, name: string, distanceUnit: DistanceUnit) {
	return prisma.exercise.create({
		data: {
			userId,
			name,
			targetMuscleGroup: 'Cardio',
			measure: 'DistanceTime',
			distanceUnit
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

function daysAgo(days: number, hour = 10, minute = 0) {
	const d = new Date();
	d.setDate(d.getDate() - days);
	d.setHours(hour, minute, 0, 0);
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

async function fillAndTickCardioSet(page: Page, name: string, setNum: number, time: string, distance: string) {
	const id = escId(name);
	await page.locator(`[id="${id}-set-${setNum}-time"]`).fill(time);
	await page.locator(`[id="${id}-set-${setNum}-distance"]`).fill(distance);
	await page.getByTestId(`${name}-set-${setNum}-action`).click();
	await expect(page.getByTestId(`${name}-set-${setNum}-action`)).toHaveAttribute('aria-checked', 'true');
}

async function waitForRecordBests(page: Page, trigger: () => Promise<unknown>) {
	const done = page.waitForResponse((res) => RECORD_BESTS_RE.test(res.url()) && res.status() === 200);
	await trigger();
	await done;
}

function makeOutboxEntry(userId: string, exerciseName: string, state: 'waiting' | 'refused', startedAt: Date) {
	const clientId = createId();
	const startedIso = startedAt.toISOString();
	const endedIso = new Date(Math.min(Date.now(), startedAt.getTime() + 60_000)).toISOString();
	return {
		clientId,
		userId,
		queuedAt: startedIso,
		label: 'Morning workout',
		state,
		attempts: state === 'refused' ? 1 : 0,
		lastAttemptAt: state === 'refused' ? startedIso : null,
		lastError: state === 'refused' ? 'Workout refused' : null,
		request: {
			clientId,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
			workoutData: {
				startedAt: startedIso,
				endedAt: endedIso,
				routineName: null,
				userBodyweight: 80,
				countsForProgression: true
			},
			workoutExercises: [
				{
					name: exerciseName,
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
	};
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

	// Verify localStorage never persists baselines or legacy liveRecordState
	const savedState = await page.evaluate(() => JSON.parse(localStorage.getItem('workoutRunes') ?? 'null'));
	expect(savedState?.liveRecordState).toBeUndefined();
	expect(savedState?.liveSessionId).toBeUndefined();
	expect(typeof savedState?.workoutData?.clientId).toBe('string');

	// Wait for transient alert pill to auto-hide before checking that stronger set does not repeat alert
	await expect(page.getByTestId('Bench press-pr-alert')).toHaveCount(0, { timeout: 7000 });

	// Add set 2 with a stronger load -> set medal moves to set 2, NO repeat alert for already-announced types
	await page.getByTestId('Bench press-add-set').click();
	await fillAndTickSet(page, 'Bench press', 2, '110', '5', '1');
	await expect(page.getByTestId('Bench press-set-2-medal')).toBeVisible();
	await expect(page.getByTestId('Bench press-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Bench press-pr-alert')).toHaveCount(0);

	// Reload keeps set 2 & session medals (via fresh recordBests) and does NOT re-fire alert
	await waitForRecordBests(page, () => page.reload());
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

test('unticking 110x5 while 90x8 remains retires alert pill, clears live region, and preserves announced dedupe', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Flat bench', targetMuscleGroup: 'Chest' }]);
	const bench = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Flat bench' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: bench.id, name: bench.name, sets: [{ reps: 8, load: 90, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Flat bench']));

	// Set 1 matches prior 90x8 (quiet)
	await fillAndTickSet(page, 'Flat bench', 1, '90', '8', '1');
	await expect(page.getByTestId('Flat bench-pr-alert')).toHaveCount(0);

	// Set 2 110x5 beats 1RM & Weight (and sessionVolume/sessionReps) -> alert pill & live region announce
	await page.getByTestId('Flat bench-add-set').click();
	await fillAndTickSet(page, 'Flat bench', 2, '110', '5', '1');
	await expect(page.getByTestId('Flat bench-pr-alert')).toBeVisible();
	await expect(page.getByTestId('pr-live-region')).toContainText('Flat bench');

	// Untick set 2 immediately -> alert pill retires and live region clears
	await page.getByTestId('Flat bench-set-2-action').click();
	await expect(page.getByTestId('Flat bench-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('pr-live-region')).toHaveText('');

	// Re-tick set 2 -> medal returns, but announced dedupe prevents alert pill replay
	await page.getByTestId('Flat bench-set-2-action').click();
	await expect(page.getByTestId('Flat bench-set-2-medal')).toBeVisible();
	await expect(page.getByTestId('Flat bench-pr-alert')).toHaveCount(0);
});

test('simultaneous two-exercise records combine into one polite aria-live announcement and do not replay on reload', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [
		{ name: 'Alpha press', targetMuscleGroup: 'Chest' },
		{ name: 'Beta squat', targetMuscleGroup: 'Quads' }
	]);
	const alpha = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Alpha press' } });
	const beta = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Beta squat' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: alpha.id, name: alpha.name, sets: [{ reps: 5, load: 80, RIR: 1 }] },
		{ exerciseId: beta.id, name: beta.name, targetMuscleGroup: 'Quads', sets: [{ reps: 5, load: 120, RIR: 1 }] }
	]);

	let releaseHold!: () => void;
	const holdPromise = new Promise<void>((resolve) => {
		releaseHold = resolve;
	});
	let holdActive = true;
	await page.route(RECORD_BESTS_RE, async (route) => {
		if (holdActive) {
			const response = await route.fetch();
			await holdPromise;
			await route.fulfill({ response });
			return;
		}
		await route.continue();
	});

	await startBlankWorkout(page);
	await quickAdd(page, ['Alpha press', 'Beta squat']);
	await fillAndTickSet(page, 'Alpha press', 1, '90', '5', '1');
	await fillAndTickSet(page, 'Beta squat', 1, '130', '5', '1');

	// Release held snapshot so both exercises qualify in the SAME sync pass
	holdActive = false;
	releaseHold();

	const liveRegion = page.getByTestId('pr-live-region');
	await expect(liveRegion).toContainText('Alpha press');
	await expect(liveRegion).toContainText('Beta squat');
	await expect(page.getByTestId('Alpha press-pr-alert')).toBeVisible();
	await expect(page.getByTestId('Beta squat-pr-alert')).toBeVisible();

	// Reload does not replay alerts or announcements
	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Alpha press-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('Beta squat-pr-alert')).toHaveCount(0);
	await expect(liveRegion).toHaveText('');
});

test('two-context updates: newer workout, LB->KG unit change, and exercise rename invalidate medals on reload', async ({
	page,
	userData
}) => {
	// 1. Newer workout saved in another context (115 kg) removes stale 105 kg medal on reload
	await createExercises(userData.userId, [{ name: 'Sync bench', targetMuscleGroup: 'Chest' }]);
	const syncBench = await prisma.exercise.findFirstOrThrow({
		where: { userId: userData.userId, name: 'Sync bench' }
	});
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: syncBench.id, name: syncBench.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Sync bench']));
	await fillAndTickSet(page, 'Sync bench', 1, '105', '5', '1');
	await expect(page.getByTestId('Sync bench-set-1-medal')).toBeVisible();

	await seedPriorWorkout(userData.userId, new Date(Date.now() - 10_000), [
		{ exerciseId: syncBench.id, name: syncBench.name, sets: [{ reps: 5, load: 115, RIR: 1 }] }
	]);
	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Sync bench-set-1-medal')).toHaveCount(0);

	// 2. Rename elsewhere: old draft name no longer matches renamed exercise ID
	await prisma.exercise.update({ where: { id: syncBench.id }, data: { name: 'Sync bench renamed' } });
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		if (raw?.workoutExercises?.[0]?.sets?.[0]) raw.workoutExercises[0].sets[0].load = 150;
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});
	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Sync bench-set-1-medal')).toHaveCount(0);

	// 3. LB -> KG change (99.896 vs 99.90 kg): rounds same in KG -> 0 medals after reload
	await prisma.userSettings.upsert({
		where: { userId: userData.userId },
		create: { userId: userData.userId, homeWeightUnit: 'LB' },
		update: { homeWeightUnit: 'LB' }
	});
	await createExercises(userData.userId, [{ name: 'Unit bench', targetMuscleGroup: 'Chest' }]);
	const unitBench = await prisma.exercise.findFirstOrThrow({
		where: { userId: userData.userId, name: 'Unit bench' }
	});
	await seedPriorWorkout(userData.userId, daysAgo(4), [
		{ exerciseId: unitBench.id, name: unitBench.name, sets: [{ reps: 1, load: 99.896, RIR: 0 }] }
	]);

	await page.evaluate(() => localStorage.removeItem('workoutRunes'));
	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Unit bench']));
	// Force KG draft load 99.90 while home unit is LB (220.23 vs 220.24 lb -> medal in LB)
	await page.getByTestId('Unit bench-unit-toggle').click();
	await fillAndTickSet(page, 'Unit bench', 1, '99.9', '1', '0');
	await expect(page.getByTestId('Unit bench-set-1-medal')).toBeVisible();

	await prisma.userSettings.upsert({
		where: { userId: userData.userId },
		create: { userId: userData.userId, homeWeightUnit: 'KG' },
		update: { homeWeightUnit: 'KG' }
	});
	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Unit bench-set-1-medal')).toHaveCount(0);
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
	await page.getByTestId('Back squat-add-set').click();
	await page.locator('[id="Back\\ squat-set-2-load"]').fill('200');
	await page.locator('[id="Back\\ squat-set-2-reps"]').fill('5');
	await page.locator('[id="Back\\ squat-set-2-RIR"]').fill('0');
	await expect(page.getByTestId('Back squat-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Back squat-set-2-medal')).toHaveCount(0);

	await waitForRecordBests(page, () => quickAdd(page, ['Bicep curl']));
	await fillAndTickSet(page, 'Bicep curl', 1, '20', '8', '1');
	await page.getByLabel('add-mini-set-to-set-1-of-Bicep curl').click();
	await page.locator('[id="Bicep\\ curl-set-1-mini-set-1-load"]').fill('15');
	await page.locator('[id="Bicep\\ curl-set-1-mini-set-1-reps"]').fill('10');
	await page.locator('[id="Bicep\\ curl-set-1-mini-set-1-RIR"]').fill('0');
	await expect(page.getByTestId('Bicep curl-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Bicep curl-session-medal')).toHaveCount(0);

	const draftClientId = await page.evaluate(
		() => JSON.parse(localStorage.getItem('workoutRunes') ?? 'null')?.workoutData?.clientId as string | undefined
	);
	expect(typeof draftClientId).toBe('string');

	let sawDraftClientId = false;
	await page.context().route(RECORD_BESTS_RE, async (route) => {
		const rawInput = new URL(route.request().url()).searchParams.get('input') ?? '';
		if (draftClientId && rawInput.includes(draftClientId)) sawDraftClientId = true;
		await route.continue();
	});

	// Inject a legacy skipped set row on Back squat so we confirm Save keeps zeroed [0,0,0] skipped rows
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		raw.workoutExercises[0].sets.push({
			reps: 99,
			load: 250,
			RIR: 0,
			skipped: true,
			completed: true,
			miniSets: []
		});
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});
	await waitForRecordBests(page, () => page.reload());
	expect(sawDraftClientId).toBe(true);
	await page.context().unroute(RECORD_BESTS_RE);

	await page.getByRole('button', { name: 'Next' }).click();
	await page.getByRole('button', { name: 'Remove and finish' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);

	const summary = page.getByTestId('finish-records-summary');
	await expect(summary).toBeVisible();
	await expect(summary).toContainText('new records');
	await expect(summary).not.toContainText('potential');
	await expect(page.getByTestId('finish-records-list')).toHaveCount(0);
	await page.getByTestId('finish-records-toggle').click();
	const list = page.getByTestId('finish-records-list');
	await expect(list).toBeVisible();
	await expect(list).toContainText('Back squat');
	await expect(list).toContainText('110 kg');
	await expect(list).not.toContainText('200 kg');
	await expect(list).not.toContainText('250 kg');
	await expect(list).not.toContainText('Bicep curl');
	await expect(list).toContainText('Based on your history. Profile and Dashboard update after you save.');
	await expect(list).not.toContainText('right now');

	let createBody = '';
	await page.route(CREATE_RE, async (route) => {
		createBody = route.request().postData() ?? '';
		await route.continue();
	});
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForURL('/workouts');
	expect(createBody).not.toContain('liveRecordState');
	expect(createBody).not.toContain('liveRecordAnnounced');
	expect(createBody).not.toContain('announced');
	expect(createBody).not.toContain('baselines');
	const parsedCreate = JSON.parse(createBody);
	const createInput = parsedCreate?.json ?? parsedCreate?.[0]?.json ?? parsedCreate;
	expect(createInput?.clientId).toBe(draftClientId);
	expect(createInput?.workoutExercisesSets?.[0]).toEqual([
		expect.objectContaining({ reps: 5, load: 110, RIR: 1, skipped: false, setIndex: 0 }),
		expect.objectContaining({ reps: 0, load: 0, RIR: 0, skipped: true, setIndex: 1 })
	]);

	await page.goto('/profile');
	await expect(page.getByTestId('profile-records-section')).toContainText('Back squat');
	await expect(page.getByTestId('profile-records-section')).not.toContainText('Bicep curl');
	await expect(page.getByTestId('profile-records-section')).toContainText('110 kg');

	await page.goto('/dashboard');
	await expect(page.getByTestId('personal-records-section')).toContainText('Back squat');
	await expect(page.getByTestId('personal-records-section')).toContainText('110 kg');
	await expect(page.getByTestId('personal-records-section')).not.toContainText('Bicep curl');
});

test('pending workoutOutbox hard-blocks medals before flush with distinct waiting vs refused copy and releases after flush', async ({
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

	const now = new Date();
	const earlierToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
	const waitingEntry = makeOutboxEntry(userData.userId, 'Overhead press', 'waiting', earlierToday);
	await page.addInitScript(
		({ key, entry }) => {
			if (!sessionStorage.getItem('seededPrOutbox')) {
				localStorage.setItem(key, JSON.stringify([entry]));
				sessionStorage.setItem('seededPrOutbox', 'yes');
			}
		},
		{ key: OUTBOX_KEY, entry: waitingEntry }
	);

	// Block workouts.create so the queued 60 kg workout stays unsent while Workout #2 runs
	await page.route(CREATE_RE, (route) => route.abort('internetdisconnected'));
	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Overhead press']));

	// HARD-BLOCKED BEFORE FLUSH: even 55 kg (> saved 50 kg) must show zero medals, zero pills, empty live region
	await fillAndTickSet(page, 'Overhead press', 1, '55', '5', '1');
	await expect(page.getByTestId('Overhead press-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Overhead press-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('pr-live-region')).toHaveText('');

	// Finish screen shows non-blocking WAITING note while Save stays enabled
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect(page.getByTestId('finish-records-outbox-note')).toContainText('waits to send');
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();

	// Switch queued entry to refused via cross-tab storage event -> distinct refused/needs-action copy!
	const refusedEntry = { ...waitingEntry, state: 'refused' as const, lastError: 'Refused' };
	await page.evaluate(
		({ key, entry }) => {
			localStorage.setItem(key, JSON.stringify([entry]));
			window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify([entry]) }));
		},
		{ key: OUTBOX_KEY, entry: refusedEntry }
	);
	await expect(page.getByTestId('finish-records-outbox-note')).toContainText('refused or needs action');

	// Clear outbox while Finish stays open -> automatically revalidates & reveals 55 kg summary without leaving Finish
	const afterDiscardBests = page.waitForResponse((res) => RECORD_BESTS_RE.test(res.url()) && res.status() === 200);
	await page.evaluate((key) => {
		localStorage.setItem(key, JSON.stringify([]));
		window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify([]) }));
	}, OUTBOX_KEY);
	await afterDiscardBests;
	await expect(page.getByTestId('finish-records-outbox-note')).toHaveCount(0);
	await expect(page.getByTestId('finish-records-summary')).toBeVisible();

	// Re-queue waiting entry while still on Finish -> note returns and summary hides immediately
	await page.evaluate(
		({ key, entry }) => {
			localStorage.setItem(key, JSON.stringify([entry]));
			window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify([entry]) }));
		},
		{ key: OUTBOX_KEY, entry: waitingEntry }
	);
	await expect(page.getByTestId('finish-records-outbox-note')).toContainText('waits to send');
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);

	// Back to exercises, reconnect and flush 60 kg -> fresh recordBests releases blocker!
	await page.getByRole('button', { name: 'Previous' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);

	await page.unroute(CREATE_RE);
	const flushedCreate = page.waitForResponse((res) => CREATE_RE.test(res.url()) && res.status() === 200);
	const refreshedBests = page.waitForResponse((res) => RECORD_BESTS_RE.test(res.url()) && res.status() === 200);
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await flushedCreate;
	await refreshedBests;

	// Against flushed 60 kg: 55 kg stays quiet; 65 kg now earns a medal (without repeating the alert
	// already announced when the outbox was temporarily cleared on Finish)
	await expect(page.getByTestId('Overhead press-set-1-medal')).toHaveCount(0);
	await page.getByTestId('Overhead press-set-1-action').click();
	await fillAndTickSet(page, 'Overhead press', 1, '65', '5', '1');
	await expect(page.getByTestId('Overhead press-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Overhead press-pr-alert')).toHaveCount(0);
});

test('failed online baseline fetch auto-retries once, shows non-blocking Finish unavailable+Retry, and recovers', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Deadlift', targetMuscleGroup: 'Hamstrings' }]);
	const dl = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Deadlift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: dl.id, name: dl.name, targetMuscleGroup: 'Hamstrings', sets: [{ reps: 5, load: 140, RIR: 1 }] }
	]);

	let attempts = 0;
	await page.route(RECORD_BESTS_RE, (route) => {
		attempts++;
		return route.abort('internetdisconnected');
	});

	await startBlankWorkout(page);
	await quickAdd(page, ['Deadlift']);
	await fillAndTickSet(page, 'Deadlift', 1, '150', '5', '1');
	await expect(page.getByTestId('Deadlift-set-1-medal')).toHaveCount(0);
	await expect.poll(() => attempts).toBeGreaterThanOrEqual(2);

	// Navigate to Finish -> non-blocking unavailable message + Retry button, Save stays enabled!
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect(page.getByTestId('finish-records-unavailable')).toContainText(
		"Couldn't check personal records right now. Saving still works."
	);
	await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();

	// Restore network and click Retry -> summary appears
	await page.unroute(RECORD_BESTS_RE);
	await waitForRecordBests(page, () => page.getByTestId('finish-records-retry').click());
	await expect(page.getByTestId('finish-records-summary')).toBeVisible();
});

test('cardio distance unit mismatch (KM->MI quiet, MI->KM 4.828 km) and metre precision (4,998 m -> 5,000 m) across alert, Finish, Profile, and Dashboard', async ({
	page,
	userData
}) => {
	// 1. KM -> MI (draft logs 3 km while server changed to MI -> 3000 m < 4500 m -> quiet)
	const kmToMi = await seedCardioExercise(userData.userId, 'Run km to mi', 'KM');
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{
			exerciseId: kmToMi.id,
			name: kmToMi.name,
			targetMuscleGroup: 'Cardio',
			sets: [{ distanceMeters: 4500, timeSeconds: 1200 }]
		}
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Run km to mi']));
	await prisma.exercise.update({ where: { id: kmToMi.id }, data: { distanceUnit: 'MI' } });
	await fillAndTickCardioSet(page, 'Run km to mi', 1, '15:00', '3');
	await waitForRecordBests(page, () => page.evaluate(() => window.dispatchEvent(new Event('focus'))));
	await expect(page.getByTestId('Run km to mi-set-1-medal')).toHaveCount(0);

	// 2. Metre precision: 4,998 m -> 5,000 m shows 5.000 km / prev 4.998 km across live, Finish, Profile, Dashboard
	const track = await seedCardioExercise(userData.userId, 'Track run', 'KM');
	await seedPriorWorkout(userData.userId, daysAgo(2), [
		{
			exerciseId: track.id,
			name: track.name,
			targetMuscleGroup: 'Cardio',
			sets: [{ distanceMeters: 4998, timeSeconds: 1200 }]
		}
	]);
	await page.evaluate(() => localStorage.removeItem('workoutRunes'));
	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Track run']));
	await fillAndTickCardioSet(page, 'Track run', 1, '20:00', '5');
	await expect(page.getByTestId('Track run-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('pr-live-region')).toContainText('5.000 km');

	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await page.getByTestId('finish-records-toggle').click();
	await expect(page.getByTestId('finish-records-list')).toContainText('5.000 km');
	await expect(page.getByTestId('finish-records-list')).toContainText('4.998 km');

	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForURL('/workouts');

	await page.goto('/profile');
	await expect(page.getByTestId('profile-records-section')).toContainText('5.000 km');

	await page.goto('/dashboard');
	await expect(page.getByTestId('personal-records-section')).toContainText('5.000 km');
	await expect(page.getByTestId('personal-records-section')).toContainText('4.998 km');

	// 3. Reverse MI -> KM: draft logs 3 mi (4828.032 m) while server changed to KM (4500 m history),
	//    with Finish recordBests held so we verify loading UI + Save stays enabled before resolving to 4.828 km!
	const miToKm = await seedCardioExercise(userData.userId, 'Run mi to km', 'MI');
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{
			exerciseId: miToKm.id,
			name: miToKm.name,
			targetMuscleGroup: 'Cardio',
			sets: [{ distanceMeters: 4500, timeSeconds: 1200 }]
		}
	]);
	await page.evaluate(() => localStorage.removeItem('workoutRunes'));
	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Run mi to km']));
	await prisma.exercise.update({ where: { id: miToKm.id }, data: { distanceUnit: 'KM' } });
	await fillAndTickCardioSet(page, 'Run mi to km', 1, '20:00', '3');

	let releaseFinish!: () => void;
	const holdFinish = new Promise<void>((resolve) => {
		releaseFinish = resolve;
	});
	let markFulfilled!: () => void;
	const fulfilled = new Promise<void>((resolve) => {
		markFulfilled = resolve;
	});
	let heldOnFinish = false;
	await page.context().route(RECORD_BESTS_RE, async (route) => {
		if (!heldOnFinish) {
			heldOnFinish = true;
			const response = await route.fetch();
			await holdFinish;
			await route.fulfill({ response });
			markFulfilled();
			return;
		}
		await route.continue();
	});
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect.poll(() => heldOnFinish).toBe(true);
	await expect(page.getByTestId('finish-records-loading')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
	releaseFinish();
	await fulfilled;
	await page.context().unroute(RECORD_BESTS_RE);

	await expect(page.getByTestId('finish-records-loading')).toHaveCount(0);
	await expect(page.getByTestId('finish-records-summary')).toBeVisible();
	await page.getByTestId('finish-records-toggle').click();
	await expect(page.getByTestId('finish-records-list')).toContainText('4.828 km');
	await expect(page.getByTestId('finish-records-list')).toContainText('4.500 km');
});

test('future-time refusal and both retime guards revalidate Finish screen accurately', async ({ page, userData }) => {
	await createExercises(userData.userId, [{ name: 'Retime squat', targetMuscleGroup: 'Quads' }]);
	const sq = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Retime squat' } });
	const baseDay = daysAgo(2, 10, 0);
	const pad = (n: number) => String(n).padStart(2, '0');
	const baseDateStr = `${baseDay.getFullYear()}-${pad(baseDay.getMonth() + 1)}-${pad(baseDay.getDate())}`;

	// First-ever workout at 10:00 = 100 kg; second workout at 11:00 = 115 kg
	await seedPriorWorkout(userData.userId, daysAgo(2, 10, 0), [
		{ exerciseId: sq.id, name: sq.name, targetMuscleGroup: 'Quads', sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);
	await seedPriorWorkout(userData.userId, daysAgo(2, 11, 0), [
		{ exerciseId: sq.id, name: sq.name, targetMuscleGroup: 'Quads', sets: [{ reps: 5, load: 115, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Retime squat']));
	await fillAndTickSet(page, 'Retime squat', 1, '110', '5', '1');

	// Set start time >2h in the future -> Save refused with times-to-fix & Finish summary hidden
	const futureAt = new Date(Date.now() + 3 * 3600_000);
	await page.evaluate((iso) => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		if (raw?.workoutData) raw.workoutData.startedAt = iso;
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	}, futureAt.toISOString());
	await page.goto('/workouts/manage/overview');
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByTestId('times-to-fix')).toBeVisible();
	await expect(page.locator('#workout-date')).toBeVisible();

	// Guard 1: retime 110 kg to 08:00 (before first-ever 10:00 100 kg) -> 0 medals
	await waitForRecordBests(page, async () => {
		await page.locator('#workout-date').fill(baseDateStr);
		await page.locator('#workout-start-time').fill('08:00');
		await page.locator('#workout-start-time').dispatchEvent('change');
	});
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);

	// Guard 2: retime 110 kg to 10:30 (strictly between 10:00 100 kg and 11:00 115 kg) -> 0 medals
	await waitForRecordBests(page, async () => {
		await page.locator('#workout-start-time').fill('10:30');
		await page.locator('#workout-start-time').dispatchEvent('change');
	});
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);

	// Control: retime to 12:00 (after 11:00 115 kg), go Previous to bump load to 120 kg, return to Finish
	await waitForRecordBests(page, async () => {
		await page.locator('#workout-start-time').fill('12:00');
		await page.locator('#workout-start-time').dispatchEvent('change');
	});
	await page.getByRole('button', { name: 'Previous' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
	await page.getByTestId('Retime squat-set-1-action').click();
	await fillAndTickSet(page, 'Retime squat', 1, '120', '5', '1');
	await waitForRecordBests(page, () => page.getByRole('button', { name: 'Next' }).click());
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect(page.getByTestId('finish-records-summary')).toBeVisible();
	await page.getByTestId('finish-records-toggle').click();
	await expect(page.getByTestId('finish-records-list')).toContainText('120 kg');
	await expect(page.getByTestId('finish-records-list')).toContainText('100 kg');
});

test('past workout edit makes zero recordBests calls, preserves skipped set row in editById, and shows no medals, alerts, or finish summary', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Row', targetMuscleGroup: 'Lats' }]);
	const row = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Row' } });
	await seedPriorWorkout(userData.userId, daysAgo(5), [
		{ exerciseId: row.id, name: row.name, targetMuscleGroup: 'Lats', sets: [{ reps: 8, load: 60, RIR: 1 }] }
	]);
	const latest = await seedPriorWorkout(userData.userId, daysAgo(2), [
		{
			exerciseId: row.id,
			name: row.name,
			targetMuscleGroup: 'Lats',
			sets: [
				{ reps: 8, load: 65, RIR: 1, skipped: false },
				{ reps: 0, load: 0, RIR: 0, skipped: true }
			]
		}
	]);

	let recordBestsCalls = 0;
	await page.route(RECORD_BESTS_RE, async (route) => {
		recordBestsCalls++;
		await route.continue();
	});

	let editBody = '';
	await page.route(/\/trpc\/workouts\.editById/, async (route) => {
		editBody = route.request().postData() ?? '';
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
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForURL('/workouts');

	expect(recordBestsCalls).toBe(0);
	const parsedEdit = JSON.parse(editBody);
	const editInput = parsedEdit?.json ?? parsedEdit?.[0]?.json ?? parsedEdit;
	expect(editInput?.data?.workoutExercisesSets?.[0]).toEqual([
		expect.objectContaining({ reps: 8, load: 300, RIR: 1, skipped: false, setIndex: 0 }),
		expect.objectContaining({ reps: 0, load: 0, RIR: 0, skipped: true, setIndex: 1 })
	]);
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

	await page.getByRole('button', { name: 'Discard workout' }).click();
	await page.getByRole('button', { name: 'Yes, discard' }).click();
	await page.waitForURL('/workouts');

	releaseFirst();
	await page.waitForTimeout(300);
	const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('workoutRunes') ?? 'null'));
	expect(saved?.workoutData ?? null).toBeNull();
	expect(saved?.liveRecordAnnounced ?? null).toBeNull();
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

		await page.evaluate(() => localStorage.removeItem('workoutRunes'));
	}
});

test('legacy PR #111 draft with liveSessionId and liveRecordState.announced migrates quietly on reload without re-announcing', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Legacy bench', targetMuscleGroup: 'Chest' }]);
	const bench = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Legacy bench' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: bench.id, name: bench.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Legacy bench']));
	await fillAndTickSet(page, 'Legacy bench', 1, '105', '5', '1');
	await expect(page.getByTestId('Legacy bench-set-1-medal')).toBeVisible();

	const legacyKeys = ['1rm', 'weight', 'setVolume', 'sessionVolume'].map((t) => `Legacy bench\u0000${t}`);
	await page.evaluate(
		({ userId, keys }) => {
			const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
			if (raw?.workoutData) delete raw.workoutData.clientId;
			delete raw.liveRecordAnnounced;
			raw.liveSessionId = 'legacy-session-1';
			raw.liveRecordState = {
				workoutKey: `${userId}|legacy-session-1`,
				baselineScopeKey: 'old-scope',
				homeWeightUnit: 'KG',
				assistanceWeightSetIds: [],
				baselines: [],
				announced: keys
			};
			localStorage.setItem('workoutRunes', JSON.stringify(raw));
		},
		{ userId: userData.userId, keys: legacyKeys }
	);

	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Legacy bench-set-1-medal')).toBeVisible();
	await expect(page.getByTestId('Legacy bench-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('pr-live-region')).toHaveText('');

	const migrated = await page.evaluate(() => JSON.parse(localStorage.getItem('workoutRunes') ?? 'null'));
	expect(typeof migrated?.workoutData?.clientId).toBe('string');
	expect(migrated?.liveSessionId).toBeUndefined();
	expect(migrated?.liveRecordState).toBeUndefined();
	expect(migrated?.liveRecordAnnounced).toEqual({
		userId: userData.userId,
		clientId: migrated.workoutData.clientId,
		keys: legacyKeys
	});
});

test('fractional and INT4-overflow reps/RIR cannot tick, identify the field, advertise no medals, and never queue on outbox', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Checked bench', targetMuscleGroup: 'Chest' }]);
	const bench = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Checked bench' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: bench.id, name: bench.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Checked bench']));

	// 1. Fractional reps (5.5) -> refused, identifies reps, no medal/alert/announcement
	await page.locator('[id="Checked\\ bench-set-1-load"]').fill('110');
	await page.locator('[id="Checked\\ bench-set-1-reps"]').fill('5.5');
	await page.locator('[id="Checked\\ bench-set-1-RIR"]').fill('1');
	await page.getByTestId('Checked bench-set-1-action').click();
	await expect(page.getByTestId('Checked bench-set-1-action')).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('[id="Checked\\ bench-set-1-reps"]')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByTestId('Checked bench-missing')).toContainText('reps');
	await expect(page.getByTestId('Checked bench-set-1-medal')).toHaveCount(0);
	await expect(page.getByTestId('Checked bench-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('pr-live-region')).toHaveText('');

	// 2. Fractional RIR (1.5) -> refused, identifies RIR, no medal
	await page.locator('[id="Checked\\ bench-set-1-reps"]').fill('5');
	await page.locator('[id="Checked\\ bench-set-1-RIR"]').fill('1.5');
	await page.getByTestId('Checked bench-set-1-action').click();
	await expect(page.getByTestId('Checked bench-set-1-action')).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('[id="Checked\\ bench-set-1-RIR"]')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByTestId('Checked bench-missing')).toContainText('RIR');
	await expect(page.getByTestId('Checked bench-set-1-medal')).toHaveCount(0);

	// 3. Out-of-range INT4 reps (2147483648) -> refused, identifies reps, no medal
	await page.locator('[id="Checked\\ bench-set-1-reps"]').fill('2147483648');
	await page.locator('[id="Checked\\ bench-set-1-RIR"]').fill('1');
	await page.getByTestId('Checked bench-set-1-action').click();
	await expect(page.getByTestId('Checked bench-set-1-action')).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('[id="Checked\\ bench-set-1-reps"]')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByTestId('Checked bench-missing')).toContainText('reps');
	await expect(page.getByTestId('Checked bench-set-1-medal')).toHaveCount(0);

	// 4. Already-ticked draft with INT4 overflow injected into storage -> Finish shows 0 claims, Save fails cleanly, outbox stays empty
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		if (raw?.workoutExercises?.[0]?.sets?.[0]) {
			raw.workoutExercises[0].sets[0].load = 110;
			raw.workoutExercises[0].sets[0].reps = 2147483648;
			raw.workoutExercises[0].sets[0].RIR = 1;
			raw.workoutExercises[0].sets[0].completed = true;
		}
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});
	await waitForRecordBests(page, () => page.goto('/workouts/manage/overview'));
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Checked bench, set 1: reps must be a whole number')).toBeVisible();
	const outbox = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), OUTBOX_KEY);
	expect(outbox).toEqual([]);
	const savedCount = await prisma.workout.count({ where: { userId: userData.userId } });
	expect(savedCount).toBe(1);
});

test('deleting or reordering a draft exercise never transfers its alert pill or replays announcements', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [
		{ name: 'Alpha press', targetMuscleGroup: 'Chest' },
		{ name: 'Beta row', targetMuscleGroup: 'Lats' }
	]);
	const alpha = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Alpha press' } });
	const beta = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Beta row' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: alpha.id, name: alpha.name, sets: [{ reps: 5, load: 100, RIR: 1 }] },
		{ exerciseId: beta.id, name: beta.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Alpha press', 'Beta row']));

	// Tick Beta row at 80×10 (wins Set Volume/Session Volume/Session Reps, NOT 1RM) so index 0 stays in liveByExerciseIndex after delete
	await page.locator('[id="Beta\\ row-set-1-load"]').fill('80');
	await page.locator('[id="Beta\\ row-set-1-reps"]').fill('10');
	await page.locator('[id="Beta\\ row-set-1-RIR"]').fill('1');
	await page.getByTestId('Beta row-set-1-action').click();
	await expect(page.getByTestId('Beta row-pr-alert')).toBeVisible();
	await expect(page.getByTestId('Beta row-pr-alert')).not.toContainText('1RM');

	// Tick Alpha press at 150×8 -> gets active PR pill (leading with 1RM) and aria-live announcement
	await page.locator('[id="Alpha\\ press-set-1-load"]').fill('150');
	await page.locator('[id="Alpha\\ press-set-1-reps"]').fill('8');
	await page.locator('[id="Alpha\\ press-set-1-RIR"]').fill('1');
	await page.getByTestId('Alpha press-set-1-action').click();
	await expect(page.getByTestId('Alpha press-pr-alert')).toBeVisible();
	await expect(page.getByTestId('Alpha press-pr-alert')).toContainText('1RM');
	await expect(page.getByTestId('pr-live-region')).toContainText('Alpha press');

	// Delete Alpha press -> Beta row (now index 0) must NOT inherit Alpha's 1RM pill, and aria-live clears Alpha
	await page.getByTestId('Alpha press-menu-button').click();
	await page.getByRole('menuitem', { name: 'Delete' }).click();
	await expect(page.getByTestId('Alpha press-pr-alert')).toHaveCount(0);
	if ((await page.getByTestId('Beta row-pr-alert').count()) > 0) {
		await expect(page.getByTestId('Beta row-pr-alert')).not.toContainText('1RM');
	}
	await expect(page.getByTestId('pr-live-region')).not.toContainText('Alpha press');

	// Reorder persistence check: add Alpha back at 150×8 (already announced) and swap order on reload -> no replay
	await quickAdd(page, ['Alpha press']);
	await page.locator('[id="Alpha\\ press-set-1-load"]').fill('150');
	await page.locator('[id="Alpha\\ press-set-1-reps"]').fill('8');
	await page.locator('[id="Alpha\\ press-set-1-RIR"]').fill('1');
	await page.getByTestId('Alpha press-set-1-action').click();
	await expect(page.getByTestId('Alpha press-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('pr-live-region')).not.toContainText('Alpha press');

	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		if (Array.isArray(raw?.workoutExercises) && raw.workoutExercises.length === 2) {
			raw.workoutExercises = [raw.workoutExercises[1], raw.workoutExercises[0]];
			localStorage.setItem('workoutRunes', JSON.stringify(raw));
		}
	});
	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Alpha press-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('Beta row-pr-alert')).toHaveCount(0);
	await expect(page.getByTestId('pr-live-region')).toHaveText('');
});

test('mixed valid PR + invalid ticked draft hides Finish claims and preprocess failure never overwrites clipboard', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Mixed lift', targetMuscleGroup: 'Chest' }]);
	const lift = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Mixed lift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: lift.id, name: lift.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Mixed lift']));

	// Tick valid PR set 1 (110×5)
	await page.locator('[id="Mixed\\ lift-set-1-load"]').fill('110');
	await page.locator('[id="Mixed\\ lift-set-1-reps"]').fill('5');
	await page.locator('[id="Mixed\\ lift-set-1-RIR"]').fill('1');
	await page.getByTestId('Mixed lift-set-1-action').click();
	await expect(page.getByTestId('Mixed lift-set-1-medal')).toBeVisible();

	// Inject a second already-ticked invalid set (fractional mini-set reps 5.5) into localStorage
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		raw.workoutExercises[0].sets.push({
			reps: 5,
			load: 100,
			RIR: 1,
			skipped: false,
			completed: true,
			miniSets: [{ reps: 5.5, load: 80, RIR: 0, completed: true }]
		});
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});

	await waitForRecordBests(page, () => page.goto('/workouts/manage/overview'));
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);

	// Spy on navigator.clipboard.writeText to guarantee Save preprocess failure never touches the clipboard
	await page.evaluate(() => {
		(window as unknown as { __clipboardWrites: number }).__clipboardWrites = 0;
		const spy = async () => {
			(window as unknown as { __clipboardWrites: number }).__clipboardWrites += 1;
		};
		try {
			Object.defineProperty(navigator, 'clipboard', {
				value: { writeText: spy, readText: async () => 'sentinel' },
				configurable: true
			});
		} catch {
			if (navigator.clipboard) navigator.clipboard.writeText = spy;
		}
	});

	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Mixed lift, set 2 mini-set 1: reps must be a whole number')).toBeVisible();
	const clipboardWrites = await page.evaluate(
		() => (window as unknown as { __clipboardWrites: number }).__clipboardWrites
	);
	expect(clipboardWrites).toBe(0);
	const outbox = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), OUTBOX_KEY);
	expect(outbox).toEqual([]);
	expect(await prisma.workout.count({ where: { userId: userData.userId } })).toBe(1);
});

test('Overview shows provisional copy and does not block Save or award records if exercise is renamed elsewhere', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Rename lift', targetMuscleGroup: 'Chest' }]);
	const lift = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Rename lift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: lift.id, name: lift.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Rename lift']));
	await page.locator('[id="Rename\\ lift-set-1-load"]').fill('110');
	await page.locator('[id="Rename\\ lift-set-1-reps"]').fill('5');
	await page.locator('[id="Rename\\ lift-set-1-RIR"]').fill('1');
	await page.getByTestId('Rename lift-set-1-action').click();

	await waitForRecordBests(page, () => page.goto('/workouts/manage/overview'));
	const summary = page.getByTestId('finish-records-summary');
	await expect(summary).toBeVisible();
	await expect(summary).toContainText('new records');
	await expect(summary).not.toContainText('potential');

	// Rename the exercise in DB while staying on Overview
	await prisma.exercise.update({ where: { id: lift.id }, data: { name: 'Rename lift v2' } });

	// Save must still succeed without blocking, reconcile the stale claim in toast, and neither Profile nor Dashboard awards a record
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForURL('/workouts');
	await expect(page.getByText('Saved with no new personal records after checking your latest history.')).toBeVisible();

	await page.goto('/profile');
	await expect(page.getByTestId('profile-records-section')).not.toContainText('Rename lift');
	await page.goto('/dashboard');
	await expect(page.getByRole('main')).toBeVisible();
	await expect(page.getByTestId('personal-records-section')).toHaveCount(0);
	await expect(page.getByRole('main')).not.toContainText('Rename lift');
});

test('INT4-max valid reps never display Infinity or infinity symbol in live region or Finish summary', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Huge reps lift', targetMuscleGroup: 'Chest' }]);
	const lift = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Huge reps lift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: lift.id, name: lift.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Huge reps lift']));
	await page.locator('[id="Huge\\ reps\\ lift-set-1-load"]').fill('100');
	await page.locator('[id="Huge\\ reps\\ lift-set-1-reps"]').fill('2147483647');
	await page.locator('[id="Huge\\ reps\\ lift-set-1-RIR"]').fill('0');
	await page.getByTestId('Huge reps lift-set-1-action').click();

	const liveRegionText = await page.getByTestId('pr-live-region').textContent();
	expect(liveRegionText ?? '').not.toContain('Infinity');
	expect(liveRegionText ?? '').not.toContain('∞');

	await waitForRecordBests(page, () => page.goto('/workouts/manage/overview'));
	const summary = page.getByTestId('finish-records-summary');
	if ((await summary.count()) > 0) {
		await page.getByTestId('finish-records-toggle').click();
		const listText = await page.getByTestId('finish-records-list').textContent();
		expect(listText ?? '').not.toContain('Infinity');
		expect(listText ?? '').not.toContain('∞');
	}
});

test('over-cap loads are refused at entry (KG, LB, LEVEL), hide Finish claims, and land offline-queued workouts in refused state', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [
		{ name: 'Cap KG', targetMuscleGroup: 'Chest' },
		{ name: 'Cap LB', targetMuscleGroup: 'Chest' },
		{ name: 'Cap Level', targetMuscleGroup: 'Chest' }
	]);
	const capKg = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Cap KG' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: capKg.id, name: capKg.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Cap KG', 'Cap LB', 'Cap Level']));
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		const units: Record<string, string> = { 'Cap KG': 'KG', 'Cap LB': 'LB', 'Cap Level': 'LEVEL' };
		for (const ex of raw.workoutExercises) {
			if (units[ex.name]) ex.weightUnit = units[ex.name];
		}
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});
	await waitForRecordBests(page, () => page.reload());

	// 1. KG over-cap -> refused locally, names 10,000 kg, aria-invalid
	await page.locator('[id="Cap\\ KG-set-1-load"]').fill('10001');
	await page.locator('[id="Cap\\ KG-set-1-reps"]').fill('5');
	await page.locator('[id="Cap\\ KG-set-1-RIR"]').fill('1');
	await page.getByTestId('Cap KG-set-1-action').click();
	await expect(page.getByTestId('Cap KG-set-1-action')).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('[id="Cap\\ KG-set-1-load"]')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByTestId('Cap KG-missing')).toContainText('10,000 kg');
	await expect(page.getByTestId('Cap KG-set-1-medal')).toHaveCount(0);

	// 2. LB over-cap -> refused locally, names 22,046 lb
	await page.locator('[id="Cap\\ LB-set-1-load"]').fill('22047');
	await page.locator('[id="Cap\\ LB-set-1-reps"]').fill('5');
	await page.locator('[id="Cap\\ LB-set-1-RIR"]').fill('1');
	await page.getByTestId('Cap LB-set-1-action').click();
	await expect(page.getByTestId('Cap LB-set-1-action')).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('[id="Cap\\ LB-set-1-load"]')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByTestId('Cap LB-missing')).toContainText('22,046 lb');

	// 3. LEVEL over-cap -> refused locally, names level (not kg)
	await page.locator('[id="Cap\\ Level-set-1-load"]').fill('10001');
	await page.locator('[id="Cap\\ Level-set-1-reps"]').fill('5');
	await page.locator('[id="Cap\\ Level-set-1-RIR"]').fill('1');
	await page.getByTestId('Cap Level-set-1-action').click();
	await expect(page.getByTestId('Cap Level-set-1-action')).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('[id="Cap\\ Level-set-1-load"]')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByTestId('Cap Level-missing')).toContainText('level of at most 10,000');

	// 4. Mixed draft: valid PR set + injected over-cap ticked set -> Finish hides summary, Save fails locally
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		raw.workoutExercises[0].sets = [
			{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] },
			{ reps: 5, load: 10001, RIR: 1, skipped: false, completed: true, miniSets: [] }
		];
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});
	await waitForRecordBests(page, () => page.goto('/workouts/manage/overview'));
	await expect(page.getByTestId('finish-records-summary')).toHaveCount(0);
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Cap KG, set 2: load must be at most 10,000 kg')).toBeVisible();
	expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), OUTBOX_KEY)).toEqual([]);

	// 5. Offline-queued workout with over-cap load -> on sync, server refuses with BAD_REQUEST and it lands in refused state
	const queuedClientId = createId();
	await page.evaluate(
		({ key, userId, clientId }) => {
			const nowIso = new Date(Date.now() - 60_000).toISOString();
			const entry = {
				clientId,
				userId,
				queuedAt: nowIso,
				label: 'Queued overcap workout',
				state: 'waiting',
				attempts: 0,
				lastAttemptAt: null,
				lastError: null,
				request: {
					clientId,
					timeZone: 'UTC',
					workoutData: {
						startedAt: nowIso,
						endedAt: new Date().toISOString(),
						userBodyweight: 80,
						routineName: null,
						countsForProgression: true
					},
					workoutExercises: [
						{
							exerciseIndex: 0,
							name: 'Cap KG',
							targetMuscleGroup: 'Chest',
							customMuscleGroup: null,
							bodyweightFraction: null,
							setType: 'Straight',
							repRangeStart: 5,
							repRangeEnd: 10,
							weightUnit: 'KG'
						}
					],
					workoutExercisesSets: [[{ setIndex: 0, reps: 5, load: 10001, RIR: 1, skipped: false }]],
					workoutExercisesMiniSets: [[[]]]
				}
			};
			localStorage.setItem(key, JSON.stringify([entry]));
		},
		{ key: OUTBOX_KEY, userId: userData.userId, clientId: queuedClientId }
	);
	let createResBody = '';
	page.on('response', async (res) => {
		if (res.url().includes('/trpc/workouts.create')) {
			createResBody = await res.text().catch(() => '');
		}
	});
	await page.goto('/workouts');
	// Opening /workouts auto-syncs waiting outbox entries; wait for the server refusal to land in fix/discard state
	await expect
		.poll(async () => {
			const outbox = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), OUTBOX_KEY);
			return outbox[0] ? { state: outbox[0].state, error: outbox[0].lastError } : null;
		})
		.toEqual({ state: 'refused', error: 'Cap KG, set 1: load must be at most 10,000 kg' });
	expect(createResBody).toContain('Cap KG, set 1: load must be at most 10,000 kg');
	await expect(page.getByText(/Cap KG, set 1: load must be at most 10,000 kg/)).toBeVisible();
});

test('Profile loads cleanly without Infinity or OOM when an extreme historical load (1e307 kg) is already stored', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Legacy monster', targetMuscleGroup: 'Chest' }]);
	const ex = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Legacy monster' } });
	await seedPriorWorkout(userData.userId, daysAgo(5), [
		{ exerciseId: ex.id, name: ex.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);
	await seedPriorWorkout(userData.userId, daysAgo(2), [
		{ exerciseId: ex.id, name: ex.name, sets: [{ reps: 5, load: 1e307, RIR: 0 }] }
	]);

	await page.goto('/profile');
	await expect(page.getByTestId('profile-milestones')).toBeVisible();
	const mainText = (await page.getByRole('main').textContent()) ?? '';
	expect(mainText).not.toContain('Infinity');
	expect(mainText).not.toContain('∞');
});

test('starting an unfinished drop mini-set keeps medals visible on other exercises', async ({ page, userData }) => {
	await createExercises(userData.userId, [
		{ name: 'Medal lift', targetMuscleGroup: 'Chest' },
		{ name: 'Drop lift', targetMuscleGroup: 'Chest' }
	]);
	const medalLift = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Medal lift' } });
	const dropLift = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Drop lift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: medalLift.id, name: medalLift.name, sets: [{ reps: 5, load: 100, RIR: 1 }] },
		{ exerciseId: dropLift.id, name: dropLift.name, sets: [{ reps: 10, load: 50, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Medal lift', 'Drop lift']));

	// Tick PR on Medal lift
	await page.locator('[id="Medal\\ lift-set-1-load"]').fill('110');
	await page.locator('[id="Medal\\ lift-set-1-reps"]').fill('5');
	await page.locator('[id="Medal\\ lift-set-1-RIR"]').fill('1');
	await page.getByTestId('Medal lift-set-1-action').click();
	await expect(page.getByTestId('Medal lift-set-1-medal')).toBeVisible();

	// Add a ticked set on Drop lift with an unfinished drop mini-set (pre-filled load, empty reps/RIR)
	await page.evaluate(() => {
		const raw = JSON.parse(localStorage.getItem('workoutRunes') ?? 'null');
		const drop = raw.workoutExercises.find((ex: { name: string }) => ex.name === 'Drop lift');
		drop.sets = [
			{
				reps: 10,
				load: 50,
				RIR: 1,
				skipped: false,
				completed: true,
				miniSets: [{ load: 40, reps: undefined, RIR: undefined, completed: false }]
			}
		];
		localStorage.setItem('workoutRunes', JSON.stringify(raw));
	});
	await waitForRecordBests(page, () => page.reload());
	await expect(page.getByTestId('Medal lift-set-1-medal')).toBeVisible();
});

test('medals stay visible on screen when a refocus re-check fails on a patchy connection', async ({
	page,
	userData
}) => {
	await createExercises(userData.userId, [{ name: 'Focus lift', targetMuscleGroup: 'Chest' }]);
	const focusLift = await prisma.exercise.findFirstOrThrow({ where: { userId: userData.userId, name: 'Focus lift' } });
	await seedPriorWorkout(userData.userId, daysAgo(3), [
		{ exerciseId: focusLift.id, name: focusLift.name, sets: [{ reps: 5, load: 100, RIR: 1 }] }
	]);

	await startBlankWorkout(page);
	await waitForRecordBests(page, () => quickAdd(page, ['Focus lift']));

	await page.locator('[id="Focus\\ lift-set-1-load"]').fill('110');
	await page.locator('[id="Focus\\ lift-set-1-reps"]').fill('5');
	await page.locator('[id="Focus\\ lift-set-1-RIR"]').fill('1');
	await page.getByTestId('Focus lift-set-1-action').click();
	await expect(page.getByTestId('Focus lift-set-1-medal')).toBeVisible();

	// Make subsequent recordBests calls fail (including auto-retry)
	let failedCalls = 0;
	await page.context().route(RECORD_BESTS_RE, async (route) => {
		failedCalls += 1;
		await route.fulfill({ status: 500, body: 'server hiccup' });
	});

	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect.poll(() => failedCalls).toBeGreaterThanOrEqual(2);
	await expect(page.getByTestId('Focus lift-set-1-medal')).toBeVisible();

	// (a) Reconnect ('online' event) with failing recordBests keeps medal on screen
	const beforeOnline = failedCalls;
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect.poll(() => failedCalls).toBeGreaterThanOrEqual(beforeOnline + 1);
	await expect(page.getByTestId('Focus lift-set-1-medal')).toBeVisible();

	// (b) Opening Finish on a bad connection, tapping Retry (failing), and going back keeps medal on screen
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect(page.getByTestId('finish-records-unavailable')).toBeVisible();
	const beforeRetry = failedCalls;
	await page.getByTestId('finish-records-retry').click();
	await expect.poll(() => failedCalls).toBeGreaterThanOrEqual(beforeRetry + 1);
	await expect(page.getByTestId('finish-records-unavailable')).toBeVisible();
	await page.getByRole('button', { name: 'Previous' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
	await expect(page.getByTestId('Focus lift-set-1-medal')).toBeVisible();

	// (c) Adding a second exercise on a bad connection keeps first exercise's medal on screen
	await createExercises(userData.userId, [{ name: 'Extra curl', targetMuscleGroup: 'Biceps' }]);
	const beforeAdd = failedCalls;
	await quickAdd(page, ['Extra curl']);
	await expect.poll(() => failedCalls).toBeGreaterThanOrEqual(beforeAdd + 1);
	await expect(page.getByTestId('Focus lift-set-1-medal')).toBeVisible();

	await page.context().unroute(RECORD_BESTS_RE);
});
