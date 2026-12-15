import { expect, test } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import {
	createExercises,
	createMesocycle,
	createTemplateExerciseSplit,
	deleteRoutine,
	editRoutine,
	expectBox,
	pickExercise,
	pickRoutine,
	saveRoutine
} from './commonFunctions';

import { createCaller } from '../../src/lib/trpc/router';

const prisma = new PrismaClient();

test.beforeEach(async ({ page }) => {
	await page.goto('/exercise-splits');
	await createTemplateExerciseSplit(page);
	await page.getByRole('link', { name: 'Mesocycles' }).click();
});

test('create a mesocycle', async ({ page }) => {
	await expect(page.getByRole('main')).toContainText('Active No active mesocycle All No mesocycles found');
	await page.getByLabel('create-new-mesocycle').click();
	await page.getByLabel('Mesocycle name').fill('My Mesocycle');
	await page.getByLabel('Mesocycle duration').fill('6');
	// Suggested plan for 6 weeks, then make week 1 easier
	await expect(page.getByLabel('Week 6 effort')).toContainText('Deload');
	await page.getByLabel('Week 1 effort').click();
	await page.getByRole('option', { name: '4 RIR' }).click();
	await page.getByRole('button', { name: 'Next' }).click();

	// No routine library to pick, and no routines step: a block uses My routines
	await expect(page.getByText('Pick one')).toHaveCount(0);
	await page.getByLabel('Take last set to failure').click();
	await page.locator('span > .absolute').click();
	await page.getByRole('button', { name: 'Save' }).click();

	await expect(page.getByRole('status').filter({ hasText: 'Mesocycle created successfully' })).toBeVisible({
		timeout: 10000
	});
	await page.getByRole('link', { name: 'My Mesocycle Unused' }).click();
	await expect(page.getByRole('tabpanel')).toContainText('My Mesocycle No dates available Unused');
	await expect(page.getByRole('tabpanel')).toContainText('Weekly effort 6 weeks');
	await expect(page.getByTestId('mesocycle-weekly-effort').locator('> *')).toHaveText([
		'W1: 4 RIR',
		'W2: 2 RIR',
		'W3: 2 RIR',
		'W4: 1 RIR',
		'W5: 0 RIR',
		'W6: Deload'
	]);
	await expect(page.getByRole('tabpanel')).toContainText('Start overload percentage 1.25% Last set to failure');

	await page.getByRole('tab', { name: 'Routines' }).click();
	await expect(page.getByTestId('routine-card-name')).toHaveText([
		'Pull A',
		'Push A',
		'Legs A',
		'Pull B',
		'Push B',
		'Legs B'
	]);
	await page.getByRole('button', { name: 'Show the exercises of Pull A' }).click();
	await expect(page.getByRole('main')).toContainText('Pull-ups 3 Straight sets of 5 to 15 reps');
});

test('Routines tab: a card for each routine in My routines order, closed to start; several can be open; Edit opens that routine', async ({
	page
}) => {
	await createMesocycle(page, { exerciseSplitCreated: true });
	await page.goto('/mesocycles');
	await page.getByRole('link', { name: 'MyMeso Active' }).first().click();
	await page.getByRole('tab', { name: 'Routines' }).click();

	// A list like My routines: name, how many exercises and the unit, the muscle groups; all closed
	await expect(page.getByTestId('routine-card-name')).toHaveText([
		'Pull A',
		'Push A',
		'Legs A',
		'Pull B',
		'Push B',
		'Legs B'
	]);
	const pullA = page.getByTestId('routine-card').filter({ hasText: 'Pull A' }).first();
	await expect(pullA).toContainText('4 exercises · KG');
	for (const muscle of ['Lats', 'Traps', 'Biceps', 'Rear delts']) await expect(pullA).toContainText(muscle);
	await expect(page.getByTestId('routine-card-exercises')).toHaveCount(0);
	// No strip of routine tabs, no menu on the cards (they are changed in My routines), no top link
	await expect(page.getByRole('tab', { name: 'Pull A' })).toHaveCount(0);
	await expect(page.getByLabel('Routine Pull A options')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Edit ›' })).toHaveCount(0);

	// Several open at once; Hide closes one
	await page.getByRole('button', { name: 'Show the exercises of Pull A' }).click();
	await page.getByRole('button', { name: 'Show the exercises of Push A' }).click();
	await expect(page.getByTestId('routine-card-exercises')).toHaveCount(2);
	await expect(page.getByTestId('routine-card-exercises').first()).toContainText('Barbell rows');
	await page.getByRole('button', { name: 'Close Pull A' }).click();
	await expect(page.getByTestId('routine-card-exercises')).toHaveCount(1);
	await expect(page.getByTestId('routine-card-exercises')).not.toContainText('Barbell rows');

	// Edit on an opened routine goes to that routine in My routines
	await page.getByRole('link', { name: 'Edit' }).click();
	await page.waitForURL(/\/exercise-splits\/edit\?routine=Push%20A/);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Push A');
});

test('delete a mesocycle', async ({ page }) => {
	await page.getByLabel('create-new-mesocycle').click();
	await page.getByLabel('Mesocycle name').fill('MesoToDelete');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL('/mesocycles/manage/progression');
	await page.getByRole('button', { name: 'Save' }).click();
	await page.getByRole('link', { name: 'MesoToDelete Unused' }).click();
	await page.getByLabel('mesocycle-options').click();
	await page.getByRole('menuitem', { name: 'Delete' }).click();
	await page.getByRole('button', { name: 'Yes, delete' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Mesocycle deleted successfully' })).toBeVisible({
		timeout: 10000
	});
	await expect(page.getByRole('main')).toContainText('No mesocycles found');
});

test('edit a mesocycle', async ({ page }) => {
	await page.getByLabel('create-new-mesocycle').click();
	await page.getByLabel('Mesocycle name').fill('MesoName');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL('/mesocycles/manage/progression');
	await page.getByRole('button', { name: 'Save' }).click();

	await page.getByRole('link', { name: 'MesoName Unused' }).click();
	await page.getByLabel('mesocycle-options').click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	// One page: the name, the weeks and the settings together, no steps
	await page.getByLabel('Mesocycle name').fill('MesoName (edited)');
	await page.locator('#mesocycle-force-RIR-matching').click();
	await page.getByLabel('Take last set to failure').click();
	await page.locator('span > .absolute').click();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Mesocycle edited successfully' })).toBeVisible({
		timeout: 10000
	});

	// Back on the list
	await page.waitForURL('/mesocycles');
	await page.getByRole('link', { name: 'MesoName (edited) Unused' }).click();
	await expect(page.locator('h3')).toContainText('MesoName (edited)');
	await expect(page.getByRole('tabpanel')).toContainText('Weekly effort 5 weeks');
	await expect(page.getByTestId('mesocycle-weekly-effort').locator('> *')).toHaveText([
		'W1: 3 RIR',
		'W2: 2 RIR',
		'W3: 1 RIR',
		'W4: 0 RIR',
		'W5: Deload'
	]);
	await expect(page.getByRole('tabpanel')).toContainText('Start overload percentage 1.25% Last set to failure');
});

test('start and stop a mesocycle', async ({ page }) => {
	await page.getByLabel('create-new-mesocycle').click();
	await page.getByLabel('Mesocycle name').fill('MesoName');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL('/mesocycles/manage/progression');
	await page.getByRole('button', { name: 'Save' }).click();
	await page.getByRole('link', { name: 'MesoName Unused' }).click();
	await page.getByRole('button', { name: 'Start mesocycle' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Mesocycle started successfully' })).toBeVisible({
		timeout: 10000
	});
	await expect(page.getByRole('tabpanel')).toContainText(`MesoName ${new Date().toLocaleDateString('en-US')} Active`);
	await page.getByRole('link', { name: 'Mesocycles' }).click();
	await expect(page.getByRole('main')).toContainText("Active MesoName Active All MesoName Active That's all");
	await page.getByRole('link', { name: 'MesoName Active' }).first().click();
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Mesocycle stopped successfully' })).toBeVisible({
		timeout: 10000
	});
	await expect(page.getByRole('tabpanel')).toContainText(
		`MesoName ${new Date().toLocaleDateString('en-US')} to ${new Date().toLocaleDateString('en-US')} Completed`
	);
	// A finished block is its workouts: no Routines tab, and it follows My routines no more
	await expect(page.getByRole('tab', { name: 'Routines' })).toHaveCount(0);
	await expect(page.getByRole('tab', { name: 'Workouts' })).toBeVisible();
	expect(
		(await prisma.mesocycle.findFirstOrThrow({ where: { name: 'MesoName', endDate: { not: null } } })).exerciseSplitId
	).toBeNull();
	await page.getByRole('link', { name: 'Mesocycles' }).click();
	await expect(page.getByRole('main')).toContainText("Active No active mesocycle All MesoName Completed That's all");
});

test('a block starts with My routines as they are when it starts', async ({ page, userData }) => {
	await page.getByLabel('create-new-mesocycle').click();
	await page.getByLabel('Mesocycle name').fill('MesoName');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL('/mesocycles/manage/progression');
	await page.getByRole('button', { name: 'Save' }).click();

	// My routines change before the block starts: 4 sets of face pulls
	await editRoutine(page, 'Pull A');
	await page.getByLabel('Face pulls options').click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await page.locator('#exercise-sets').fill('4');
	await page.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click();
	await saveRoutine(page);

	await page.goto('/mesocycles');
	await page.getByRole('link', { name: 'MesoName Unused' }).click();
	await page.getByRole('button', { name: 'Start mesocycle' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Mesocycle started successfully' })).toBeVisible({
		timeout: 10000
	});
	await page.reload();
	await page.getByRole('tab', { name: 'Routines' }).click();
	await page.getByRole('button', { name: 'Show the exercises of Pull A' }).click();
	await expect(page.getByRole('main')).toContainText('Face pulls 4 Straight sets of 15 to 30 reps Rear delts');
	const list = await prisma.exerciseSplit.findUniqueOrThrow({ where: { userId: userData.userId } });
	expect((await prisma.mesocycle.findFirstOrThrow({ where: { userId: userData.userId } })).exerciseSplitId).toBe(
		list.id
	);
});

test('add routines mid-block; trained routines keep their workouts', async ({ page, userData }) => {
	await createExercises(userData.userId, ['Barbell bench press']);
	await createMesocycle(page, { exerciseSplitCreated: true });
	// Saving a workout is covered in workouts.spec.ts; here it is the prerequisite for editing routines.
	const block = await prisma.mesocycle.findFirstOrThrow({ where: { userId: userData.userId } });
	const caller = createCaller({ event: {} as never, userId: userData.userId });
	const { workoutId } = await caller.workouts.create({
		timeZone: 'UTC',
		workoutData: {
			userBodyweight: 100,
			routineName: 'Legs A',
			startedAt: new Date(),
			workoutOfMesocycle: { mesocycle: { id: block.id } }
		},
		workoutExercises: [
			{
				name: 'Calf raises',
				targetMuscleGroup: 'Calves',
				bodyweightFraction: 1,
				setType: 'Straight',
				repRangeStart: 10,
				repRangeEnd: 20,
				exerciseIndex: 0
			}
		],
		workoutExercisesSets: [
			[12, 12, 11].map((reps, setIndex) => ({ setIndex, reps, load: 50, RIR: setIndex === 2 ? 0 : 3, skipped: false }))
		],
		workoutExercisesMiniSets: [[[], [], []]]
	});
	const saved = await prisma.workout.findUniqueOrThrow({
		where: { id: workoutId },
		include: { workoutOfMesocycle: true }
	});
	expect(saved).toMatchObject({ routineName: 'Legs A', workoutOfMesocycle: { mesocycleId: block.id } });

	await page.getByRole('link', { name: 'Mesocycles' }).click();
	await page.getByRole('link', { name: 'MyMeso Active' }).first().click();
	await page.getByRole('tab', { name: 'Routines' }).click();
	await page.goto('/exercise-splits');
	// Routines are edited in My routines; Legs A keeps its workout wherever it moves
	await deleteRoutine(page, 'Push A');
	await page.getByRole('link', { name: 'New routine' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Hotel gym - Full body');
	await page.getByLabel('add-exercise').click();
	await pickExercise(page, 'Barbell bench press');
	await page.getByLabel('Sets').fill('3');
	await page.getByRole('button', { name: 'Add exercise' }).click();
	await saveRoutine(page);

	// Legs A still shows its workout; Push A is gone; the new routine can be picked
	// The saved workout may be on the previous local date if this test crosses midnight.
	// Pin only the display clock so it cannot cross another midnight between load and assertion.
	const displayedAt = new Date();
	await page.clock.setFixedTime(displayedAt);
	const expectedStatus = await page.evaluate(
		({ startedAt, displayedAt }) => {
			const calendarDay = (instant: string) => {
				const date = new Date(instant);
				return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
			};
			const days = calendarDay(displayedAt) - calendarDay(startedAt);
			return days <= 0 ? 'Done today' : days === 1 ? 'Done yesterday' : `Done ${days} days ago`;
		},
		{ startedAt: saved.startedAt.toISOString(), displayedAt: displayedAt.toISOString() }
	);
	await page.goto('/workouts/manage/start');
	await expect(page.getByRole('radio', { name: /^Legs A/ })).toContainText(expectedStatus);
	await expect(page.getByRole('main')).not.toContainText('Push A');
	await expect(page.getByRole('main')).toContainText('Hotel gym - Full body Not done yet');
	await page.getByPlaceholder('Type here').fill('100');
	await pickRoutine(page, 'Legs A');
	await page.getByRole('button', { name: 'Next' }).click();
	await expectBox(page.locator('[id="Calf\\ raises-set-1-load"]'), '50');
});

test('finish a block once its weeks are over', async ({ page, userData }) => {
	await page.getByLabel('create-new-mesocycle').click();
	await page.getByLabel('Mesocycle name').fill('OneWeekBlock');
	await page.getByLabel('Mesocycle duration').fill('1');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL('/mesocycles/manage/progression');
	await page.getByLabel('Start immediately').click();
	await page.getByRole('button', { name: 'Save' }).click();
	await page.waitForURL('/mesocycles');

	// Still in week 1: no finish prompt
	await page.goto('/workouts/manage/start');
	await expect(page.getByRole('main')).toContainText('Week 1 of 1');
	await expect(page.getByRole('button', { name: 'Finish block' })).toHaveCount(0);

	// Pretend the block started 8 days ago
	await prisma.mesocycle.updateMany({
		where: { userId: userData.userId, name: 'OneWeekBlock' },
		data: { startDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) }
	});
	await page.reload();
	await expect(page.getByRole('main')).toContainText('Block past its planned schedule');
	await page.getByRole('button', { name: 'Finish block' }).click();
	await page.waitForURL(/\/mesocycles\/[a-zA-Z0-9]+(\?completion)/);
});
