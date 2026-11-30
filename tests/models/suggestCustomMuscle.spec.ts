import { test, expect, type Locator, type Page } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import { createExercises, pickRoutine } from './commonFunctions';

const prisma = new PrismaClient();

/**
 * Picking Custom as an exercise's muscle group suggests the custom names already in use, as chips under the text
 * box: most used first, filtered by what's typed, the archived exercises' names left out, on every screen with the form
 */

const chips = (page: Page) => page.getByTestId('custom-muscle-chip');
const chipNames = async (scope: Page | Locator) =>
	(await scope.getByTestId('custom-muscle-chip').allTextContents()).map((text) => text.trim());
// Exact: the chips' labels ("Use custom muscle group TVA") contain it too
const box = (page: Page) => page.getByLabel('Custom muscle group', { exact: true });

async function pickMuscleGroup(page: Page, name: string) {
	await page.getByRole('combobox', { name: 'Primary muscle group' }).click();
	await page.getByRole('option', { name, exact: true }).click();
}

/** TVA on two exercises, Soleus on one, a built-in one, and a name only an archived exercise has */
async function seed(userId: string) {
	await createExercises(userId, [
		{ name: 'Dead bug', targetMuscleGroup: 'Custom', customMuscleGroup: 'TVA' },
		{ name: 'Hollow hold', targetMuscleGroup: 'Custom', customMuscleGroup: 'TVA' },
		{ name: 'Seated calf raise', targetMuscleGroup: 'Custom', customMuscleGroup: 'Soleus' },
		{ name: 'Flat press', targetMuscleGroup: 'Chest' }
	]);
	await prisma.exercise.create({
		data: { userId, name: 'Old drill', targetMuscleGroup: 'Custom', customMuscleGroup: 'Retired', archived: true }
	});
}

async function openNewExercise(page: Page) {
	await page.goto('/exercises');
	await page.getByRole('button', { name: 'New exercise', exact: true }).click();
	await page.getByLabel('Name', { exact: true }).fill('Standing calf raise');
}

test('Custom shows the names in use, most used first, never an archived exercise’s; a built-in group shows none', async ({
	page,
	userData
}) => {
	await seed(userData.userId);
	await openNewExercise(page);
	// Nothing before Custom is picked, and none for a built-in group
	await expect(chips(page)).toHaveCount(0);
	await pickMuscleGroup(page, 'Chest');
	await expect(chips(page)).toHaveCount(0);

	await pickMuscleGroup(page, 'Custom');
	await expect(page.getByTestId('custom-muscle-chips')).toContainText('Your custom groups');
	expect(await chipNames(page)).toEqual(['TVA', 'Soleus']);
	await expect(page.getByRole('button', { name: 'Use custom muscle group TVA' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Use custom muscle group Retired' })).toHaveCount(0);

	// Back to a built-in group: gone again
	await pickMuscleGroup(page, 'Biceps');
	await expect(chips(page)).toHaveCount(0);
});

test('tapping a name fills the box, and the saved exercise has exactly that name', async ({ page, userData }) => {
	await seed(userData.userId);
	await openNewExercise(page);
	await pickMuscleGroup(page, 'Custom');
	await page.getByRole('button', { name: 'Use custom muscle group TVA' }).click();
	await expect(box(page)).toHaveValue('TVA');
	// The name just used is not suggested again
	await expect(page.getByRole('button', { name: 'Use custom muscle group TVA' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Create exercise', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Standing calf raise' })).toBeVisible();
	const created = await prisma.exercise.findUniqueOrThrow({
		where: { userId_name: { userId: userData.userId, name: 'Standing calf raise' } }
	});
	expect(created).toMatchObject({ targetMuscleGroup: 'Custom', customMuscleGroup: 'TVA' });
	// Still one TVA group: the same spelling on three exercises, Soleus and the archived one's name apart
	const used = await prisma.exercise.findMany({
		where: { userId: userData.userId, targetMuscleGroup: 'Custom' },
		select: { customMuscleGroup: true }
	});
	expect([...new Set(used.map((exercise) => exercise.customMuscleGroup))].sort()).toEqual(['Retired', 'Soleus', 'TVA']);
});

test('typing filters the names: "tva" keeps TVA, the exact name hides it, nothing matching shows nothing', async ({
	page,
	userData
}) => {
	await seed(userData.userId);
	await openNewExercise(page);
	await pickMuscleGroup(page, 'Custom');
	expect(await chipNames(page)).toEqual(['TVA', 'Soleus']);

	await box(page).fill('tva');
	expect(await chipNames(page)).toEqual(['TVA']);
	// The typed "tva" is not rewritten
	await expect(box(page)).toHaveValue('tva');
	await box(page).fill('TVA');
	await expect(chips(page)).toHaveCount(0);
	await box(page).fill('sole');
	expect(await chipNames(page)).toEqual(['Soleus']);
	await box(page).fill('zzz');
	await expect(chips(page)).toHaveCount(0);
	await expect(page.getByTestId('custom-muscle-chips')).toHaveCount(0);
	await box(page).fill('');
	expect(await chipNames(page)).toEqual(['TVA', 'Soleus']);
});

test('no custom names yet: nothing under the box', async ({ page, userData }) => {
	await createExercises(userData.userId, [{ name: 'Flat press', targetMuscleGroup: 'Chest' }]);
	await openNewExercise(page);
	await pickMuscleGroup(page, 'Custom');
	await expect(box(page)).toBeVisible();
	await expect(page.getByTestId('custom-muscle-chips')).toHaveCount(0);
});

test('only 8 show, the most used first, then alphabetical', async ({ page, userData }) => {
	const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet'];
	await createExercises(
		userData.userId,
		names.map((name, index) => ({ name: `Move ${index}`, targetMuscleGroup: 'Custom', customMuscleGroup: name }))
	);
	// Zulu is used twice, so it comes first and pushes the 10th name out
	await createExercises(userData.userId, [
		{ name: 'Zulu one', targetMuscleGroup: 'Custom', customMuscleGroup: 'Zulu' },
		{ name: 'Zulu two', targetMuscleGroup: 'Custom', customMuscleGroup: 'Zulu' }
	]);
	await openNewExercise(page);
	await pickMuscleGroup(page, 'Custom');
	expect(await chipNames(page)).toEqual(['Zulu', 'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']);
});

test('the exercise’s own edit dialog suggests them too', async ({ page, userData }) => {
	await seed(userData.userId);
	const exercise = await prisma.exercise.findUniqueOrThrow({
		where: { userId_name: { userId: userData.userId, name: 'Seated calf raise' } }
	});
	await page.goto(`/exercises/${exercise.id}`);
	await page.getByLabel('exercise-options').click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	// It opens with its own name in the box: no other name contains it
	await expect(box(page)).toHaveValue('Soleus');
	await expect(chips(page)).toHaveCount(0);
	await box(page).fill('');
	expect(await chipNames(page)).toEqual(['TVA', 'Soleus']);
	await page.getByRole('button', { name: 'Use custom muscle group TVA' }).click();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Exercise saved everywhere' })).toBeVisible();
	const saved = await prisma.exercise.findUniqueOrThrow({ where: { id: exercise.id } });
	expect(saved).toMatchObject({ targetMuscleGroup: 'Custom', customMuscleGroup: 'TVA' });
});

test('a picker’s New exercise suggests them, and leaves the archived exercise’s name out', async ({
	page,
	userData
}) => {
	await seed(userData.userId);
	await page.goto('/workouts');
	await page.getByLabel('create-workout').click();
	await page.getByPlaceholder('Type here').fill('80');
	if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) await pickRoutine(page, 'Blank workout');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
	await page.getByLabel('add-exercise').click();
	const sheet = page.getByRole('dialog').filter({ hasText: 'Add exercises' });
	await sheet.getByPlaceholder('Search your exercises').fill('Standing calf');
	await sheet.getByRole('button', { name: 'New exercise', exact: true }).click();
	const form = page.getByRole('dialog', { name: 'New exercise', exact: true });
	await form.getByRole('combobox', { name: 'Primary muscle group', exact: true }).click();
	await page.getByRole('option', { name: 'Custom', exact: true }).click();
	expect(await chipNames(form)).toEqual(['TVA', 'Soleus']);
	await form.getByRole('button', { name: 'Use custom muscle group Soleus' }).click();
	await expect(form.getByLabel('Custom muscle group', { exact: true })).toHaveValue('Soleus');
});

test('the chips fit a phone, a 57-character name included: wrapped under the box, inside the screen', async ({
	page,
	userData
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	// The longest a name can be is 60; these are 57, with spaces and as one unbroken word
	const longName = 'Deep core stabilizers, obliques and transversus abdominis';
	const longWord = 'Transversus-abdominis-and-deep-core-stabilizers-groupxxx';
	expect([longName.length, longWord.length]).toEqual([57, 56]);
	const names = [
		'Transversus abdominis',
		'Brachioradialis',
		'Tibialis anterior',
		'Serratus anterior',
		longName,
		longWord
	];
	await createExercises(
		userData.userId,
		names.map((name, index) => ({ name: `Move ${index}`, targetMuscleGroup: 'Custom', customMuscleGroup: name }))
	);
	await openNewExercise(page);
	await pickMuscleGroup(page, 'Custom');
	await expect(chips(page)).toHaveCount(names.length);
	// Every name is still there, as entered
	expect((await chipNames(page)).sort()).toEqual([...names].sort());

	const within = async (label: string, locator: Locator) => {
		const rect = await locator.boundingBox();
		expect(rect, `${label} has no box`).not.toBeNull();
		expect(rect!.x, `${label} starts left of the screen`).toBeGreaterThanOrEqual(0);
		expect(
			rect!.x + rect!.width,
			`${label} ends at ${rect!.x + rect!.width}px, past the 390px screen`
		).toBeLessThanOrEqual(390);
	};
	await within('the chips block', page.getByTestId('custom-muscle-chips'));
	for (const chip of await chips(page).all()) await within(`the chip ${await chip.textContent()}`, chip);
	// What the chips must not push out of the screen
	await within('the Custom muscle group box', box(page));
	await within('the Name box', page.getByLabel('Name', { exact: true }));
	await within('the Create exercise button', page.getByRole('button', { name: 'Create exercise', exact: true }));
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
