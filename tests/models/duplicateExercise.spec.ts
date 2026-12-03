import { test, expect, type Page } from '../fixtures';
import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Duplicate on an exercise's menu: the exercise form opens with every setting copied and the name blank. Nothing is
 * saved until a name is typed and Save is tapped; Discard closes it and creates nothing. History is not copied
 */

type Settings = Omit<Prisma.ExerciseUncheckedCreateInput, 'userId' | 'name'>;

const KINDS: [string, Settings][] = [
	['plain, with a note', { targetMuscleGroup: 'Chest', note: 'Elbows at 45 degrees' }],
	['machine with weights in lb', { targetMuscleGroup: 'Quads', machineWeights: [10, 20, 30, 45], machineUnit: 'LB' }],
	[
		'machine with levels in half steps, assisted',
		{ targetMuscleGroup: 'Lats', levelsFrom: 1, levelsTo: 12, levelStep: 0.5, assisted: true }
	],
	['cardio by distance in miles', { targetMuscleGroup: 'Cardio', measure: 'DistanceTime', distanceUnit: 'MI' }],
	['cardio by time', { targetMuscleGroup: 'Cardio', measure: 'Time' }],
	[
		'reps only, with a max and a bodyweight share',
		{ targetMuscleGroup: 'Abs', repsOnly: true, maxReps: 30, bodyweightFraction: 0.64 }
	],
	['a custom muscle group', { targetMuscleGroup: 'Custom', customMuscleGroup: 'TVA' }],
	['secondary muscles', { targetMuscleGroup: 'Chest', secondaryMuscleGroups: ['Triceps', 'FrontDelts'] }]
];

const nameBox = (page: Page) => page.getByLabel('Name', { exact: true });
const openMenu = (page: Page) => page.getByLabel('exercise-options').click();

async function openDuplicate(page: Page, exerciseId: string) {
	await page.goto(`/exercises/${exerciseId}`);
	await openMenu(page);
	await page.getByRole('menuitem', { name: 'Duplicate' }).click();
	await expect(page.getByRole('heading', { name: 'Duplicate exercise' })).toBeVisible();
}

/** Every stored setting, without what is of one exercise only */
function settingsOf(row: object) {
	const settings: Record<string, unknown> = { ...row };
	for (const key of ['id', 'name', 'createdAt', 'updatedAt']) delete settings[key];
	return settings;
}

test('the menu offers Duplicate between Edit and Merge into', async ({ page, userData }) => {
	const exercise = await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Original', targetMuscleGroup: 'Chest' }
	});
	await page.goto(`/exercises/${exercise.id}`);
	await openMenu(page);
	await expect(page.getByRole('menuitem')).toHaveText(['Edit', 'Duplicate', 'Merge into…', 'Delete']);
});

test('the form opens with the name blank and ready to type, "<name> (2)" as its hint, and the settings filled in', async ({
	page,
	userData
}) => {
	const exercise = await prisma.exercise.create({
		data: {
			userId: userData.userId,
			name: 'Incline dumbbell press',
			targetMuscleGroup: 'Chest',
			note: 'Elbows at 45 degrees'
		}
	});
	await openDuplicate(page, exercise.id);
	await expect(page.getByText('Settings are copied from the original. Type a name to save the copy.')).toBeVisible();
	await expect(nameBox(page)).toHaveValue('');
	await expect(nameBox(page)).toHaveAttribute('placeholder', 'Incline dumbbell press (2)');
	await expect(nameBox(page)).toBeFocused();
	await expect(page.getByRole('combobox', { name: 'Primary muscle group' })).toContainText('Chest');
	await expect(page.getByLabel('Exercise note')).toHaveValue('Elbows at 45 degrees');
	// New exercise keeps its own example as the hint
	await page.getByRole('button', { name: 'Discard' }).click();
	await page.goto('/exercises');
	await page.getByRole('button', { name: 'New exercise', exact: true }).click();
	await expect(nameBox(page)).toHaveAttribute('placeholder', 'e.g. Incline DB press');
});

for (const [kind, settings] of KINDS) {
	test(`the copy has the same settings as the original: ${kind}`, async ({ page, userData }) => {
		const original = await prisma.exercise.create({ data: { userId: userData.userId, name: 'Original', ...settings } });
		await openDuplicate(page, original.id);
		await nameBox(page).fill('The copy');
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		// Lands on the copy's own page, the form closed
		await page.waitForURL((url) => /^\/exercises\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith(original.id));
		await expect(page.getByRole('heading', { name: 'The copy' })).toBeVisible();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		const copy = await prisma.exercise.findUniqueOrThrow({
			where: { userId_name: { userId: userData.userId, name: 'The copy' } }
		});
		expect(settingsOf(copy)).toEqual(settingsOf(original));
		expect(copy.id).not.toBe(original.id);
		// The original is as it was
		expect(await prisma.exercise.findUniqueOrThrow({ where: { id: original.id } })).toEqual(original);
	});
}

test('a blank name saves nothing; a taken name says so and keeps the form; Discard creates nothing', async ({
	page,
	userData
}) => {
	const original = await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Original', targetMuscleGroup: 'Chest' }
	});
	await prisma.exercise.create({ data: { userId: userData.userId, name: 'Taken', targetMuscleGroup: 'Chest' } });
	const count = () => prisma.exercise.count({ where: { userId: userData.userId } });
	await openDuplicate(page, original.id);

	// Empty: the browser's own required-field check stops the Save; the form stays open
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	expect(await count()).toBe(2);
	// Only spaces get past that: the form says a name is needed
	await nameBox(page).fill('   ');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByTestId('exercise-form-name-missing')).toBeVisible();
	expect(await count()).toBe(2);
	// A name already in use
	await nameBox(page).fill('Taken');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'An exercise called Taken already exists' })).toBeVisible();
	await expect(nameBox(page)).toHaveValue('Taken');
	expect(await count()).toBe(2);
	// Discard: closed, nothing created, still on the original
	await page.getByRole('button', { name: 'Discard' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(await count()).toBe(2);
	await expect(page).toHaveURL(new RegExp(`/exercises/${original.id}$`));
});

test('an exercise with workouts is locked to how it is measured; its copy is not, and starts with no history', async ({
	page,
	userData
}) => {
	const original = await prisma.exercise.create({
		data: { userId: userData.userId, name: 'Original', targetMuscleGroup: 'Chest' }
	});
	const startedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
	await prisma.workout.create({
		data: {
			userId: userData.userId,
			userBodyweight: 80,
			startedAt,
			endedAt: new Date(startedAt.getTime() + 30 * 60000),
			workoutExercises: {
				create: {
					exerciseIndex: 0,
					name: 'Original',
					exerciseId: original.id,
					targetMuscleGroup: 'Chest',
					setType: 'Straight',
					repRangeStart: 8,
					repRangeEnd: 15,
					sets: { create: [{ setIndex: 0, reps: 10, load: 50, RIR: 2, skipped: false }] }
				}
			}
		}
	});
	await page.goto(`/exercises/${original.id}`);
	await openMenu(page);
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await expect(page.getByTestId('exercise-form-measure-fixed')).toHaveText('Reps');
	await page.getByRole('button', { name: 'Close', exact: true }).click();

	await openMenu(page);
	await page.getByRole('menuitem', { name: 'Duplicate' }).click();
	await expect(page.getByTestId('exercise-form-measure-fixed')).toHaveCount(0);
	await page.getByLabel('Measured in time').click();
	await nameBox(page).fill('Timed copy');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Timed copy' })).toBeVisible();
	await expect(page.getByText('Not done yet')).toBeVisible();

	const copy = await prisma.exercise.findUniqueOrThrow({
		where: { userId_name: { userId: userData.userId, name: 'Timed copy' } }
	});
	expect(copy.measure).toBe('Time');
	expect(await prisma.workoutExercise.count({ where: { exerciseId: copy.id } })).toBe(0);
	expect((await prisma.exercise.findUniqueOrThrow({ where: { id: original.id } })).measure).toBe('Reps');
});
