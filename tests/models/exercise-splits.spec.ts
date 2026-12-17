import { test, expect, type Page } from '../fixtures';
import {
	createTemplateExerciseSplit,
	deleteRoutine,
	editRoutine,
	openExercisePicker,
	pickExercise,
	saveRoutine
} from './commonFunctions';
import { seedTemplateSplitAndMeso } from '../support/blocks';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';

const prisma = new PrismaClient();

test.beforeEach(async ({ page }) => {
	await page.goto('/exercise-splits');
});

async function editExercise(page: Page, exerciseName: string, change: () => Promise<void>) {
	await page.getByLabel(`${exerciseName} options`).click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await change();
	await page.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click();
}

const cardNames = (page: Page) => page.getByTestId('routine-card-name').allTextContents();
const card = (page: Page, name: string) =>
	page
		.getByTestId('routine-card')
		.filter({ has: page.getByTestId('routine-card-name').getByText(name, { exact: true }) });
const menuItem = async (page: Page, routine: string, item: string) => {
	// One menu open at a time
	await expect(page.getByRole('menu')).toHaveCount(0);
	await page.getByLabel(`Routine ${routine} options`, { exact: true }).click();
	return page.getByRole('menuitem', { name: item, exact: true });
};

/** My routines as saved: names in order, with each routine's exercises */
async function savedRoutines(userId: string) {
	const list = await prisma.exerciseSplit.findUnique({
		where: { userId },
		include: {
			exerciseSplitDays: {
				orderBy: { dayIndex: 'asc' },
				include: { exercises: { orderBy: { exerciseIndex: 'asc' } } }
			}
		}
	});
	return (list?.exerciseSplitDays ?? []).map((routine) => ({
		name: routine.name,
		weightUnit: routine.weightUnit,
		exercises: routine.exercises.map(({ name, sets, setType, repRangeStart, repRangeEnd }) => ({
			name,
			sets,
			setType,
			repRangeStart,
			repRangeEnd
		}))
	}));
}

test('create a routine from scratch: name and exercises on one page', async ({ page, userData }) => {
	await expect(page.getByTestId('my-routines-count')).toHaveText('No routines yet');
	await expect(page.getByRole('main')).toContainText('Create a routine for each workout you do');
	await page.getByRole('link', { name: 'New routine' }).click();
	await page.waitForURL('/exercise-splits/edit?new');
	await expect(page.getByRole('heading', { level: 2 })).toHaveText('New routine');

	// A new routine is saved, not updated; it needs a name and an exercise
	const saveButton = page.getByRole('main').getByRole('button', { name: 'Save', exact: true });
	await expect(page.getByRole('main').getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
	await saveButton.click();
	await expect(page.getByRole('status').filter({ hasText: 'Give the routine a name' })).toBeVisible();
	await page.getByLabel('Name', { exact: true }).fill('Pull');
	await saveButton.click();
	await expect(page.getByRole('status').filter({ hasText: 'Add at least one exercise' })).toBeVisible();

	// A new exercise, made from the picker
	await page.getByLabel('add-exercise').click();
	await openExercisePicker(page);
	await page.getByRole('button', { name: 'New exercise' }).click();
	await page.locator('#exercise-form-name').fill('Custom exercise');
	await page.getByRole('combobox', { name: 'Muscle group' }).click();
	await page.getByRole('option', { name: 'Custom' }).click();
	await page.getByLabel('Custom muscle group').fill('Soleus');
	await page.getByLabel('Counts bodyweight').click();
	await page.getByLabel('Exercise note').fill('Custom note');
	await page.getByRole('button', { name: 'Create exercise' }).click();
	await expect(page.getByTestId('picked-exercise-details')).toContainText('Soleus 100% of bodyweight Custom note');
	await page.locator('button').filter({ hasText: 'Independent' }).click();
	await page.getByRole('option', { name: 'Drop' }).click();
	await page.getByLabel('Rep range start').fill('15');
	await page.getByLabel('Rep range end').fill('30');
	await page.locator('#exercise-set-decrement').fill('5');
	await page.getByPlaceholder('For this routine').fill('Seat on 4');
	await page.getByRole('button', { name: 'Add exercise' }).click();

	// Reordering is a mode: its button says "Done reordering" while on, and the normal one is back after
	await page.getByRole('button', { name: 'Reorder exercises' }).click();
	await page.getByRole('button', { name: 'Done reordering' }).click();
	await expect(page.getByRole('button', { name: 'Reorder exercises' })).toBeVisible();

	// Once saved it's being edited: Update from now on
	await saveButton.click();
	// The message can show twice when the machine is slow; what counts is one routine saved
	await expect(page.getByRole('status').filter({ hasText: 'My routines saved' }).first()).toBeVisible({
		timeout: 10000
	});
	await page.waitForURL('/exercise-splits/edit?routine=Pull');
	expect((await savedRoutines(userData.userId)).map((routine) => routine.name)).toEqual(['Pull']);
	// (The exercise pop-up may still be closing: look in the page itself)
	await expect(page.getByRole('main').getByRole('heading', { level: 2, name: 'Edit routine' })).toBeVisible();
	await expect(page.getByRole('main').getByRole('button', { name: 'Update', exact: true })).toBeVisible();
	await expect(saveButton).toHaveCount(0);

	await saveRoutine(page);
	await expect(page.getByRole('heading', { level: 2 })).toHaveText('My routines');
	await expect(page.getByTestId('my-routines-count')).toHaveText('1 routine');
	await expect(card(page, 'Pull')).toContainText('1 exercise · KG');
	await expect(card(page, 'Pull')).toContainText('Soleus');
});

test('a template’s routines are added straight to My routines; adding it again names the copies “(2)”', async ({
	page,
	userData
}) => {
	await createTemplateExerciseSplit(page);
	await expect(page.getByRole('status').filter({ hasText: 'Added 6 routines' })).toBeVisible();
	await expect(page.getByTestId('my-routines-count')).toHaveText('6 routines');
	await expect(page.getByRole('main')).not.toContainText('Rest');
	expect(await cardNames(page)).toEqual(['Pull A', 'Push A', 'Legs A', 'Pull B', 'Push B', 'Legs B']);

	// Each card: its size, unit and muscles; its title lists its exercises, and closes them again
	const pullA = card(page, 'Pull A');
	const title = pullA.getByRole('button', { name: /the exercises of Pull A$/ });
	await expect(pullA).toContainText('4 exercises · KG');
	for (const muscle of ['Lats', 'Traps', 'Biceps', 'Rear delts']) await expect(pullA).toContainText(muscle);
	await expect(pullA.getByTestId('routine-card-exercises')).toHaveCount(0);
	// Closed: no button row under it
	await expect(pullA.getByRole('button', { name: 'Close Pull A' })).toHaveCount(0);
	await expect(pullA.getByRole('link', { name: 'Edit' })).toHaveCount(0);
	// The menu beside the title doesn't open the card
	await pullA.getByLabel('Routine Pull A options').click();
	await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(pullA.getByTestId('routine-card-exercises')).toHaveCount(0);
	await expect(title).toHaveAttribute('aria-expanded', 'false');
	await pullA.getByRole('button', { name: 'Show the exercises of Pull A' }).click();
	await expect(title).toHaveAttribute('aria-expanded', 'true');
	await expect(pullA.getByTestId('routine-card-exercises')).toContainText(
		'Pull-ups 3 Straight sets of 5 to 15 reps BW Lats Barbell rows 3 Straight sets of 10 to 15 reps Traps Dumbbell bicep curls 3 Straight sets of 10 to 20 reps Biceps Face pulls 3 Straight sets of 15 to 30 reps Rear delts'
	);
	await expect(pullA.getByRole('link', { name: 'Edit' })).toBeVisible();
	// The title closes it, and so does Hide at the bottom
	await pullA.getByRole('button', { name: 'Hide the exercises of Pull A' }).click();
	await expect(pullA.getByTestId('routine-card-exercises')).toHaveCount(0);
	await title.click();
	await expect(pullA.getByTestId('routine-card-exercises')).toBeVisible();
	await pullA.getByRole('button', { name: 'Close Pull A' }).click();
	await expect(pullA.getByTestId('routine-card-exercises')).toHaveCount(0);

	// Again: after the ones you have, taken names get "(2)"; still one list
	await createTemplateExerciseSplit(page);
	await expect(page.getByTestId('my-routines-count')).toHaveText('12 routines');
	const lists = await prisma.exerciseSplit.findMany({ where: { userId: userData.userId } });
	expect(lists.map((list) => list.name)).toEqual(['My routines']);
	expect((await savedRoutines(userData.userId)).map((routine) => routine.name).slice(5, 8)).toEqual([
		'Legs B',
		'Pull A (2)',
		'Push A (2)'
	]);
});

test('edit one routine: just it changes; a taken name is refused; leaving with changes asks first', async ({
	page,
	userData
}) => {
	await createTemplateExerciseSplit(page);
	const before = await savedRoutines(userData.userId);

	// A name another routine has
	await editRoutine(page, 'Pull A');
	await page.getByLabel('Name', { exact: true }).fill('Push A');
	await page.getByRole('main').getByRole('button', { name: 'Update', exact: true }).click();
	await expect(
		page.getByRole('status').filter({ hasText: 'You already have a routine called “Push A”' })
	).toBeVisible();

	// Leaving with changes: Keep editing stays, Discard leaves it as it was
	await page.getByLabel('Name', { exact: true }).fill('Hotel – Pull');
	await page.getByRole('main').getByRole('button', { name: 'Back', exact: true }).click();
	await expect(page.getByRole('dialog')).toContainText('Save your changes?');
	await page.getByRole('dialog').getByRole('button', { name: 'Keep editing' }).click();
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Hotel – Pull');
	await page.getByRole('main').getByRole('button', { name: 'Back', exact: true }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click();
	await page.waitForURL('/exercise-splits');
	expect(await savedRoutines(userData.userId)).toEqual(before);

	// Unchanged: leaving just goes
	await editRoutine(page, 'Pull A');
	await page.getByRole('main').getByRole('button', { name: 'Back', exact: true }).click();
	await page.waitForURL('/exercise-splits');
	await expect(page.getByRole('dialog')).toHaveCount(0);

	// Renamed and 4 sets of rows; leaving through the menu, saved from the question
	await editRoutine(page, 'Pull A');
	await page.getByLabel('Name', { exact: true }).fill('Hotel – Pull');
	await editExercise(page, 'Barbell rows', async () => {
		await page.locator('#exercise-sets').fill('4');
	});
	await page.getByRole('link', { name: 'Workouts' }).first().click();
	await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
	await page.waitForURL('/workouts');

	const after = await savedRoutines(userData.userId);
	expect(after.map((routine) => routine.name)).toEqual(['Hotel – Pull', ...before.slice(1).map((r) => r.name)]);
	expect(after[0].exercises.find((exercise) => exercise.name === 'Barbell rows')!.sets).toEqual(4);
	// The others are untouched
	expect(after.slice(1)).toEqual(before.slice(1));
});

test('duplicate, move and delete from the card menu, saved straight away', async ({ page, userData }) => {
	await createTemplateExerciseSplit(page);

	// The ends can't move further
	await expect(await menuItem(page, 'Pull A', 'Move up')).toHaveAttribute('data-disabled', '');
	await page.keyboard.press('Escape');
	await expect(await menuItem(page, 'Legs B', 'Move down')).toHaveAttribute('data-disabled', '');
	await page.keyboard.press('Escape');

	// Duplicate: a copy right below, same exercises
	await (await menuItem(page, 'Pull A', 'Duplicate')).click();
	await expect(page.getByRole('status').filter({ hasText: '“Pull A” duplicated' })).toBeVisible();
	await expect
		.poll(() => cardNames(page))
		.toEqual(['Pull A', 'Pull A (2)', 'Push A', 'Legs A', 'Pull B', 'Push B', 'Legs B']);
	const saved = await savedRoutines(userData.userId);
	expect(saved[1].exercises).toEqual(saved[0].exercises);

	// Move Legs B up
	await (await menuItem(page, 'Legs B', 'Move up')).click();
	await expect
		.poll(() => cardNames(page))
		.toEqual(['Pull A', 'Pull A (2)', 'Push A', 'Legs A', 'Pull B', 'Legs B', 'Push B']);

	// Delete: a warning first
	await (await menuItem(page, 'Push A', 'Delete…')).click();
	await expect(page.getByRole('dialog')).toContainText(
		'Push A has 4 exercises, which will be removed with it. Past workouts keep their records.'
	);
	await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
	await expect.poll(() => cardNames(page)).toEqual(['Pull A', 'Pull A (2)', 'Legs A', 'Pull B', 'Legs B', 'Push B']);
	expect((await savedRoutines(userData.userId)).map((routine) => routine.name)).toEqual(await cardNames(page));

	// The start page follows the order (no block)
	await page.goto('/workouts/manage/start');
	await expect(page.getByRole('radio').first()).toContainText('Blank workout');
	await expect(page.getByRole('radio').nth(1)).toContainText('Pull A');
	const startNames = await page.getByRole('radio').allTextContents();
	expect(startNames.findIndex((text) => text.startsWith('Legs B'))).toBeLessThan(
		startNames.findIndex((text) => text.startsWith('Push B'))
	);
});

test('the last routine can go: then the empty state, with both ways to start', async ({ page, userData }) => {
	await prisma.exerciseSplit.create({
		data: {
			userId: userData.userId,
			name: 'My routines',
			exerciseSplitDays: {
				create: [
					{
						name: 'Only one',
						dayIndex: 0,
						exercises: {
							create: [
								{
									exerciseIndex: 0,
									name: 'Squats',
									targetMuscleGroup: 'Quads',
									sets: 3,
									setType: 'Straight',
									repRangeStart: 5,
									repRangeEnd: 10
								}
							]
						}
					}
				]
			}
		}
	});
	await page.reload();
	await expect(await menuItem(page, 'Only one', 'Move up')).toHaveAttribute('data-disabled', '');
	await expect(page.getByRole('menuitem', { name: 'Move down', exact: true })).toHaveAttribute('data-disabled', '');
	await page.keyboard.press('Escape');
	await deleteRoutine(page, 'Only one');
	await expect(page.getByTestId('my-routines-count')).toHaveText('No routines yet');
	await expect(page.getByRole('main').getByRole('link', { name: 'Add from a template' })).toBeVisible();
	await expect(page.getByRole('main').getByRole('button', { name: 'New routine' })).toBeVisible();
});

test('changed or deleted on another device while open: asked before overwriting', async ({ page, userData }) => {
	await createTemplateExerciseSplit(page);

	// Changed elsewhere: Cancel keeps theirs, Overwrite saves mine
	await editRoutine(page, 'Pull A');
	await editExercise(page, 'Barbell rows', async () => {
		await page.locator('#exercise-sets').fill('4');
	});
	await prisma.exerciseTemplate.updateMany({
		where: { name: 'Barbell rows', exerciseSplitDay: { name: 'Pull A', exerciseSplit: { userId: userData.userId } } },
		data: { sets: 5 }
	});
	await page.getByRole('main').getByRole('button', { name: 'Update', exact: true }).click();
	// (The exercise pop-up may still be closing: pick the question by its title)
	const conflict = page.getByRole('dialog').filter({ hasText: 'Changed on another device' });
	await expect(conflict).toContainText('This routine was changed on another device since you opened it.');
	await page.keyboard.press('Escape');
	const rowsSets = async () =>
		(await savedRoutines(userData.userId))
			.find((routine) => routine.name === 'Pull A')!
			.exercises.find((exercise) => exercise.name === 'Barbell rows')!.sets;
	expect(await rowsSets()).toEqual(5);
	await page.getByRole('main').getByRole('button', { name: 'Update', exact: true }).click();
	await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
	// Saved, and still editing it
	await expect(page.getByRole('status').filter({ hasText: 'My routines saved' })).toBeVisible({ timeout: 10000 });
	expect(new URL(page.url()).pathname).toEqual('/exercise-splits/edit');
	expect(await rowsSets()).toEqual(4);

	// Deleted elsewhere: it can be saved as a new routine (at the end)
	await editRoutine(page, 'Push A');
	await page.getByLabel('Name', { exact: true }).fill('Push A again');
	await prisma.exerciseSplitDay.deleteMany({
		where: { name: 'Push A', exerciseSplit: { userId: userData.userId } }
	});
	await page.getByRole('main').getByRole('button', { name: 'Update', exact: true }).click();
	const gone = page.getByRole('dialog').filter({ hasText: 'This routine is gone' });
	await expect(gone).toContainText('“Push A” was deleted or renamed on another device');
	await gone.getByRole('button', { name: 'Save as a new routine' }).click();
	// Still editing it, now under its own name
	await page.waitForURL('/exercise-splits/edit?routine=Push%20A%20again');
	expect((await savedRoutines(userData.userId)).map((routine) => routine.name)).toEqual([
		'Pull A',
		'Legs A',
		'Pull B',
		'Push B',
		'Legs B',
		'Push A again'
	]);
});

test('the current mesocycle uses My routines: a rename, set counts, overrides, a removed routine, the order', async ({
	page,
	userData
}) => {
	await seedTemplateSplitAndMeso(userData.userId);
	const block = await prisma.mesocycle.findFirstOrThrow({ where: { userId: userData.userId } });

	// Rename Pull A, 4 sets of rows with their own overload
	await editRoutine(page, 'Pull A');
	await page.getByLabel('Name', { exact: true }).fill('Hotel – Pull');
	// No note about the block: My routines is the one place routines live
	await expect(page.getByTestId('block-follows-routines')).toHaveCount(0);
	await editExercise(page, 'Barbell rows', async () => {
		await page.locator('#exercise-sets').fill('4');
		await page.getByRole('button', { name: 'Overrides' }).click();
		await page.locator('#exercise-override-overload-percentage').click();
		await page.locator('#exercise-override-overload-percentage-value').fill('5');
		await page.getByRole('button', { name: 'Basics' }).click();
	});
	await saveRoutine(page);
	// Legs B removed; Pull B moved up
	await deleteRoutine(page, 'Legs B');
	await (await menuItem(page, 'Pull B', 'Move up')).click();
	await expect.poll(() => cardNames(page)).toEqual(['Hotel – Pull', 'Push A', 'Pull B', 'Legs A', 'Push B']);

	const rows = await prisma.exerciseTemplate.findFirstOrThrow({
		where: {
			name: 'Barbell rows',
			exerciseSplitDay: { name: 'Hotel – Pull', exerciseSplit: { userId: userData.userId } }
		}
	});
	expect([rows.sets, rows.overloadPercentage]).toEqual([4, 5]);

	// The start page lists My routines in their order, for the mesocycle
	await page.goto('/workouts/manage/start');
	await expect(page.getByRole('radio').first()).toContainText('Blank workout');
	await expect(page.getByRole('radio').nth(1)).toContainText('Hotel – Pull');
	const startNames = (await page.getByRole('radio').allTextContents()).map((text) => text.split(/ (Not|Done)/)[0]);
	expect(startNames.slice(1, 6)).toEqual(['Hotel – Pull', 'Push A', 'Pull B', 'Legs A', 'Push B']);

	// The mesocycle shows them read-only, without Legs B, with a way to edit My routines
	await page.goto(`/mesocycles/${block.id}`);
	await page.getByRole('tab', { name: 'Routines' }).click();
	await expect(page.getByTestId('routine-card-name')).toHaveText([
		'Hotel – Pull',
		'Push A',
		'Pull B',
		'Legs A',
		'Push B'
	]);
	// Each opens to its exercises, and its Edit button opens that routine in My routines
	await expect(page.getByTestId('routine-card-exercises')).toHaveCount(0);
	await page.getByRole('button', { name: 'Show the exercises of Hotel – Pull' }).click();
	await page.getByRole('link', { name: 'Edit' }).click();
	await page.waitForURL(/\/exercise-splits\/edit\?routine=/);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Hotel – Pull');
});

test('old links open My routines: a routine library, and the old all-routines editor', async ({ page }) => {
	for (const path of [
		'/exercise-splits/abc123',
		'/exercise-splits/manage/structure',
		'/exercise-splits/manage/exercises'
	]) {
		await page.goto(path);
		await page.waitForURL('/exercise-splits');
		await expect(page.getByRole('heading', { level: 2 })).toHaveText('My routines');
	}
});

test('an exercise never done and in no routine starts as Independent, 8–15 reps (not a built-in range)', async ({
	page,
	userData
}) => {
	// A built-in name (Down sets of 5 to 10 there): that range isn't used
	await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Barbell squats', targetMuscleGroup: 'Quads' }
	});
	await page.goto('/exercise-splits/edit?new');
	await page.getByLabel('Name', { exact: true }).fill('Legs');
	await page.getByLabel('add-exercise').click();
	await pickExercise(page, 'Barbell squats');
	await expect(page.locator('button').filter({ hasText: 'Independent' })).toBeVisible();
	await expect(page.locator('#exercise-rep-range-start')).toHaveValue('8');
	await expect(page.locator('#exercise-rep-range-end')).toHaveValue('15');
	await page.getByLabel('Sets').fill('3');
	await page.getByRole('button', { name: 'Add exercise' }).click();
	await expect(page.getByRole('main').getByText(/3\s+independent sets of\s+8 to 15 reps/i)).toBeVisible();
	// Saved as picked, in kg
	await expect(page.getByTestId('routine-exercise-count')).toHaveText('1 exercise');
	await saveRoutine(page);
	const saved = await savedRoutines(userData.userId);
	expect(saved.map((routine) => [routine.name, routine.weightUnit])).toEqual([['Legs', 'KG']]);
	expect(saved[0].exercises.map((exercise) => [exercise.name, exercise.sets])).toEqual([['Barbell squats', 3]]);
});

test('adding an exercise: set type from My routines, else Independent; reps only has no weights to pick', async ({
	page,
	userData
}) => {
	await createTemplateExerciseSplit(page);
	await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Hanging leg raises', targetMuscleGroup: 'Abs', repsOnly: true }
	});
	await page.goto('/exercise-splits/edit?new');
	const setType = (name: string) => page.locator('button').filter({ hasText: name });
	const weights = page.getByRole('combobox', { name: 'Weights available' });

	// In a routine already: its set type there, with weights to pick
	await page.getByLabel('add-exercise').click();
	await pickExercise(page, 'Barbell rows');
	await expect(setType('Straight')).toBeVisible();
	await expect(weights).toBeVisible();
	await page.getByRole('button', { name: 'Add exercise' }).click();

	// Never used: Independent; reps only, so no weights
	await page.getByLabel('add-exercise').click();
	await pickExercise(page, 'Hanging leg raises');
	await expect(setType('Independent')).toBeVisible();
	await expect(weights).toHaveCount(0);
	await page.getByRole('button', { name: 'Add exercise' }).click();

	// Editing it says Update
	await page.getByLabel('Hanging leg raises options').click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await expect(weights).toHaveCount(0);
	await page.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click();
	await expect(page.getByTestId('routine-exercise-count')).toHaveText('2 exercises');
});

test('weight sets live under My routines: from its menu, from a routine being edited and back, and from Exercises', async ({
	page,
	userData
}) => {
	await createTemplateExerciseSplit(page);

	// From the My routines menu; back to My routines
	await page.getByLabel('my-routines-options').click();
	await page.getByRole('menuitem', { name: 'Weight sets' }).click();
	await page.waitForURL('/exercise-splits/weight-sets');
	await expect(page.getByRole('heading', { level: 2 })).toHaveText('Weight sets');
	await page.getByRole('main').getByRole('link', { name: 'My routines' }).click();
	await page.waitForURL('/exercise-splits');

	// From a routine being edited: no question about leaving, the edits wait, and a new set can be picked
	await editRoutine(page, 'Pull A');
	await page.getByLabel('Name', { exact: true }).fill('Hotel – Pull');
	await page.getByLabel('Barbell rows options').click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await page.getByRole('link', { name: 'Manage weight sets ›' }).click();
	await page.waitForURL(/\/exercise-splits\/weight-sets\?back=/);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.getByRole('button', { name: 'Add weight set' }).click();
	await page.getByLabel('Name').fill('Hotel DBs');
	await page.getByLabel('Weight set in kilograms').click();
	await page.getByLabel('From').fill('5');
	await page.getByLabel('To', { exact: true }).fill('30');
	await page.getByLabel('Every').fill('2.5');
	await page.getByRole('button', { name: 'Add range' }).click();
	await page.getByRole('button', { name: 'Save weight set' }).click();
	await expect(page.getByTestId('weight-set-Hotel DBs')).toContainText('5–30 by 2.5 kg');
	await page.getByRole('link', { name: 'Back to the routine' }).click();
	await page.waitForURL(/\/exercise-splits\/edit\?routine=Pull/);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Hotel – Pull');
	// Straight back into the exercise that was open, to pick the new set
	await expect(page.getByLabel('Pick an exercise')).toHaveText('Barbell rows');
	await page.getByRole('combobox', { name: 'Weights available' }).click();
	await page.getByRole('option', { name: /Hotel DBs/ }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click();
	await saveRoutine(page);
	const rows = await prisma.exerciseTemplate.findFirstOrThrow({
		where: {
			name: 'Barbell rows',
			exerciseSplitDay: { name: 'Hotel – Pull', exerciseSplit: { userId: userData.userId } }
		}
	});
	const hotelDBs = await prisma.weightSet.findFirstOrThrow({ where: { name: 'Hotel DBs', userId: userData.userId } });
	expect(rows.weightSetId).toEqual(hotelDBs.id);

	// From the Exercises page too, and back there; levels aren't a weight set any more
	await page.goto('/exercises');
	await page.getByRole('link', { name: 'Weight sets ›' }).click();
	await page.waitForURL('/exercise-splits/weight-sets?back=/exercises');
	await page.getByRole('button', { name: 'Add weight set' }).click();
	await expect(page.getByLabel('Weight set in pounds')).toBeVisible();
	await expect(page.getByLabel('Machine levels')).toHaveCount(0);
	await page.getByRole('main').getByRole('link', { name: 'Exercises' }).click();
	await page.waitForURL('/exercises');

	// Settings no longer has them
	await page.goto('/settings');
	await expect(page.getByRole('main')).not.toContainText('Weight sets');
	await expect(page.getByRole('button', { name: 'Add weight set' })).toHaveCount(0);
});

test('weight sets: Edit buttons line up, and the form opens under the set being edited, in view', async ({
	page,
	userData
}) => {
	const userId = userData.userId;
	const range = (from: number, to: number, step: number) =>
		Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
	await prisma.weightSet.createMany({
		data: [
			{ userId, name: 'Anytime Fitness cable stack with a long name', unit: 'LB', weights: range(10, 200, 10) },
			{ userId, name: 'Assisted pull-up', unit: 'KG', weights: range(5, 50, 5), isAssistance: true },
			{ userId, name: 'Home', unit: 'KG', weights: [5, 10] },
			{ userId, name: 'Hotel dumbbells', unit: 'KG', weights: range(2.5, 30, 2.5) }
		]
	});
	await page.setViewportSize({ width: 390, height: 640 });
	await page.goto('/exercise-splits/weight-sets');
	const card = (name: string) => page.getByTestId(`weight-set-${name}`);
	const names = ['Anytime Fitness cable stack with a long name', 'Assisted pull-up', 'Home', 'Hotel dumbbells'];

	// Every card's Edit and ✕ sit in the same place, the long name wraps instead
	const editX = await Promise.all(
		names.map(async (name) => (await card(name).getByRole('button', { name: 'Edit' }).boundingBox())!.x)
	);
	expect(new Set(editX.map(Math.round)).size).toBe(1);

	// Edit opens the form right under that card, on screen
	const form = page.locator('form').filter({ has: page.locator('#weight-set-name') });
	const below = async (name: string) => {
		const cardBox = (await card(name).boundingBox())!;
		const formBox = (await form.boundingBox())!;
		expect(formBox.y).toBeGreaterThan(cardBox.y + cardBox.height - 1);
		expect(formBox.y - (cardBox.y + cardBox.height)).toBeLessThan(16);
	};
	await card('Assisted pull-up').getByRole('button', { name: 'Edit' }).click();
	await expect(page.locator('#weight-set-name')).toHaveValue('Assisted pull-up');
	await below('Assisted pull-up');
	await expect(page.locator('#weight-set-name')).toBeInViewport();

	// Another card's Edit moves it there: one open at a time
	await card('Hotel dumbbells').getByRole('button', { name: 'Edit' }).click();
	await expect(page.locator('#weight-set-name')).toHaveValue('Hotel dumbbells');
	await expect(form).toHaveCount(1);
	await below('Hotel dumbbells');
	await expect(page.locator('#weight-set-name')).toBeInViewport();

	// Saving still works from there
	await page.locator('#weight-set-name').fill('Hotel DBs');
	await page.getByRole('button', { name: 'Save weight set' }).click();
	await expect(card('Hotel DBs')).toContainText('2.5–30 by 2.5 kg');
	await expect(form).toHaveCount(0);

	// A new one opens by the Add button, after the list
	await page.getByRole('button', { name: 'Add weight set' }).click();
	await expect(page.locator('#weight-set-name')).toHaveValue('');
	await below('Hotel DBs');
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(form).toHaveCount(0);
});

test('a file exported before rest days went imports: its routines added, its rest day left out', async ({
	page,
	userData
}) => {
	const squats = {
		name: 'Squats',
		targetMuscleGroup: 'Quads',
		customMuscleGroup: null,
		bodyweightFraction: null,
		sets: 3,
		setType: 'Straight',
		repRangeStart: 5,
		repRangeEnd: 10,
		changeType: null,
		changeAmount: null,
		note: null,
		exerciseIndex: 0
	};
	// As an older version exported it: each routine says whether it's a rest day
	const oldExport = {
		name: 'My routines',
		exerciseSplitDays: [
			{ name: 'Legs', dayIndex: 0, isRestDay: false, weightUnit: 'KG', exercises: [squats] },
			{ name: '', dayIndex: 1, isRestDay: true, weightUnit: 'KG', exercises: [] },
			{ name: 'Legs again', dayIndex: 2, isRestDay: false, weightUnit: 'KG', exercises: [squats] }
		]
	};
	await page.goto('/exercise-splits/import');
	await page.getByLabel('Routines JSON file').setInputFiles({
		name: 'My routines.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(oldExport))
	});
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByText('Added 2 routines')).toBeVisible();
	await expect(page).toHaveURL(/\/exercise-splits$/);
	expect((await savedRoutines(userData.userId)).map((routine) => routine.name)).toEqual(['Legs', 'Legs again']);
});

test('a file the app exported imports again: the round trip adds the same routines back', async ({
	page,
	userData
}) => {
	await createTemplateExerciseSplit(page, 'Pull Push Legs 6 routines');
	const before = await savedRoutines(userData.userId);
	expect(before.length).toBeGreaterThan(0);

	// Exported as the app writes it (each exercise still carries its link to the exercise)
	const download = page.waitForEvent('download');
	await page.getByLabel('my-routines-options').click();
	await page.getByRole('menuitem', { name: 'Export' }).click();
	const file = await download;
	const path = await file.path();
	const exported = JSON.parse(readFileSync(path, 'utf8'));
	expect(exported.exerciseSplitDays[0].exercises[0]).toHaveProperty('exerciseId');

	await page.goto('/exercise-splits/import');
	await page.getByLabel('Routines JSON file').setInputFiles(path);
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByText(`Added ${before.length} routines`)).toBeVisible();
	await expect(page).toHaveURL(/\/exercise-splits$/);

	// Every routine is there twice: the second copy named "(2)", with the same exercises
	const after = await savedRoutines(userData.userId);
	expect(after).toHaveLength(before.length * 2);
	expect(after.slice(before.length)).toEqual(before.map((routine) => ({ ...routine, name: `${routine.name} (2)` })));
});

test('an import with an exercise twice in a routine renames the second one', async ({ page, userData }) => {
	const exercise = (name: string, exerciseIndex: number) => ({
		name,
		targetMuscleGroup: 'Chest',
		customMuscleGroup: null,
		bodyweightFraction: null,
		sets: 3,
		setType: 'Straight',
		repRangeStart: 5,
		repRangeEnd: 10,
		changeType: null,
		changeAmount: null,
		note: null,
		exerciseIndex
	});
	// "Bench (2)" is taken already, so the repeats skip to the next free number
	const file = {
		name: 'My routines',
		exerciseSplitDays: [
			{
				name: 'Push',
				dayIndex: 0,
				weightUnit: 'KG',
				exercises: [exercise('Bench', 0), exercise('Bench', 1), exercise('Bench (2)', 2), exercise('Bench', 3)]
			}
		]
	};
	await page.goto('/exercise-splits/import');
	await page.getByLabel('Routines JSON file').setInputFiles({
		name: 'My routines.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(file))
	});
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByText('Added 1 routine')).toBeVisible();
	const [push] = await savedRoutines(userData.userId);
	expect(push.exercises.map((saved) => saved.name)).toEqual(['Bench', 'Bench (3)', 'Bench (2)', 'Bench (4)']);

	// The routine opens: the editor lists all four
	await editRoutine(page, 'Push');
	for (const name of ['Bench', 'Bench (3)', 'Bench (2)', 'Bench (4)']) {
		await expect(page.getByLabel(`${name} options`, { exact: true })).toBeVisible();
	}
});

test('an import that is not a list of routines says so', async ({ page }) => {
	const tryFile = async (content: unknown, message: string) => {
		await page.goto('/exercise-splits/import');
		await page.getByLabel('Routines JSON file').setInputFiles({
			name: 'My routines.json',
			mimeType: 'application/json',
			buffer: Buffer.from(JSON.stringify(content))
		});
		await page.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(page.getByRole('status').filter({ hasText: message })).toBeVisible();
	};
	await tryFile({ name: 'My routines' }, 'This file has no routines to import');
	await tryFile({ name: 'My routines', exerciseSplitDays: 'Push' }, 'This file has no routines to import');
	await tryFile(
		{ name: 'My routines', exerciseSplitDays: [{ name: 'Push', dayIndex: 0, weightUnit: 'KG' }] },
		'A routine in this file has no list of exercises'
	);
});
