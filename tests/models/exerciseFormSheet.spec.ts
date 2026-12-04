import { test, expect, type Locator, type Page } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import { openExercisePicker, pickRoutine } from './commonFunctions';

const prisma = new PrismaClient();

/**
 * The five exercise form sheets (Duplicate, Edit, New on Exercises, New in Quick add, New in routine drawer):
 * - Save / Create exercise is pinned at the bottom and visible without scrolling at 390px
 * - Swipe down, background tap, and Escape do not close the sheet or drop typed text
 * - Discard / Cancel (and Close on desktop) still closes it
 * - Duplicate's name hint is "<source name> (2)"
 */

const SOURCE_NAME = 'Machine row';

async function seedExerciseAndRoutine(userId: string) {
	const exercise = await prisma.exercise.create({
		data: { userId, name: SOURCE_NAME, targetMuscleGroup: 'Lats', note: 'Pause at chest' }
	});
	await prisma.exerciseSplit.create({
		data: {
			userId,
			name: 'My routines',
			exerciseSplitDays: {
				create: {
					name: 'Pull A',
					dayIndex: 0,
					exercises: {
						create: {
							exerciseIndex: 0,
							exerciseId: exercise.id,
							name: SOURCE_NAME,
							targetMuscleGroup: 'Lats',
							sets: 3,
							setType: 'Straight',
							repRangeStart: 8,
							repRangeEnd: 12
						}
					}
				}
			}
		}
	});
	return exercise;
}

async function startWorkout(page: Page) {
	await page.goto('/workouts');
	await page.getByLabel('create-workout').click();
	await page.getByPlaceholder('Type here').fill('80');
	await pickRoutine(page, 'Pull A');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
}

/** Asserts the submit button is inside the viewport without scrolling the form */
async function expectSubmitVisibleWithoutScrolling(dialog: Locator, submitLabel: string, viewportHeight: number) {
	const submit = dialog.getByRole('button', { name: submitLabel, exact: true });
	await expect(submit).toBeVisible();
	// Check bounding box directly against the viewport — Playwright's toBeVisible does not require in-viewport
	const box = await submit.boundingBox();
	expect(box, `${submitLabel} boundingBox`).not.toBeNull();
	expect(box!.y, `${submitLabel} top in viewport`).toBeGreaterThanOrEqual(0);
	expect(box!.y + box!.height, `${submitLabel} bottom in viewport`).toBeLessThanOrEqual(viewportHeight);
}

/** Tries swipe-down, backdrop tap, and Escape on a mobile drawer and verifies it stays open with typed text */
async function expectMobileSheetStaysOpen(page: Page, dialog: Locator, typedText: string) {
	const nameInput = dialog.getByLabel('Name', { exact: true });
	await nameInput.fill(typedText);

	// Wait for vaul's opening transition to settle before measuring / dragging
	await expect(dialog).toHaveAttribute('data-vaul-drawer-visible', 'true');
	const box = await dialog.boundingBox();
	expect(box).not.toBeNull();

	// 1. Swipe down from the drawer's top drag handle
	const startX = box!.x + box!.width / 2;
	const startY = box!.y + 20;
	await page.mouse.move(startX, startY);
	await page.mouse.down();
	await page.mouse.move(startX, startY + 260, { steps: 10 });
	await page.mouse.up();

	// 2. Tap on the dimmed backdrop above the sheet
	await page.mouse.click(startX, Math.max(8, Math.floor(box!.y / 2)));

	// 3. Press Escape while focused inside the form
	await nameInput.focus();
	await page.keyboard.press('Escape');

	// vaul-svelte's close animation is 500ms; wait past it so a closing drawer cannot falsely pass
	await page.waitForTimeout(600);
	await expect(dialog).toBeVisible();
	await expect(dialog).toHaveAttribute('data-vaul-drawer-visible', 'true');
	await expect(nameInput).toHaveValue(typedText);
}

test.describe('mobile (390px)', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('Duplicate exercise: pinned Save, "<name> (2)" hint, blocks accidental dismiss, Discard closes', async ({
		page,
		userData
	}) => {
		const exercise = await seedExerciseAndRoutine(userData.userId);
		await page.goto(`/exercises/${exercise.id}`);
		await page.getByLabel('exercise-options').click();
		await page.getByRole('menuitem', { name: 'Duplicate' }).click();

		const dialog = page.getByRole('dialog', { name: 'Duplicate exercise', exact: true });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('');
		await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('placeholder', `${SOURCE_NAME} (2)`);

		await expectSubmitVisibleWithoutScrolling(dialog, 'Save', 844);
		await expectMobileSheetStaysOpen(page, dialog, 'Draft duplicate');

		await dialog.getByRole('button', { name: 'Discard', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	});

	test('Edit exercise: pinned Save, blocks accidental dismiss, Cancel closes', async ({ page, userData }) => {
		const exercise = await seedExerciseAndRoutine(userData.userId);
		await page.goto(`/exercises/${exercise.id}`);
		await page.getByLabel('exercise-options').click();
		await page.getByRole('menuitem', { name: 'Edit' }).click();

		const dialog = page.getByRole('dialog', { name: 'Edit exercise', exact: true });
		await expect(dialog).toBeVisible();

		await expectSubmitVisibleWithoutScrolling(dialog, 'Save', 844);
		await expectMobileSheetStaysOpen(page, dialog, 'Edited draft name');

		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	});

	test('New exercise on Exercises page: pinned Save, blocks accidental dismiss, Cancel closes', async ({ page }) => {
		await page.goto('/exercises');
		await page.getByRole('button', { name: 'New exercise', exact: true }).click();

		const dialog = page.getByRole('dialog', { name: 'New exercise', exact: true });
		await expect(dialog).toBeVisible();

		await expectSubmitVisibleWithoutScrolling(dialog, 'Create exercise', 844);
		await expectMobileSheetStaysOpen(page, dialog, 'Unsaved new exercise');

		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	});

	test('New exercise in Quick add: pinned Save, blocks accidental dismiss, Cancel closes', async ({
		page,
		userData
	}) => {
		await seedExerciseAndRoutine(userData.userId);
		await startWorkout(page);
		await page.getByLabel('add-exercise').click();
		const sheet = page.getByRole('dialog').filter({ hasText: 'Add exercises' });
		await sheet.getByRole('button', { name: 'New exercise', exact: true }).click();

		const dialog = page.getByRole('dialog', { name: 'New exercise', exact: true });
		await expect(dialog).toBeVisible();

		await expectSubmitVisibleWithoutScrolling(dialog, 'Create exercise', 844);
		await expectMobileSheetStaysOpen(page, dialog, 'Unsaved quick-add exercise');

		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	});

	test('New exercise in routine drawer: pinned Save, blocks accidental dismiss, Cancel closes', async ({
		page,
		userData
	}) => {
		await seedExerciseAndRoutine(userData.userId);
		await page.goto('/exercise-splits/edit?routine=Pull%20A');
		await page.getByLabel('add-exercise').click();
		await openExercisePicker(page);
		await page.getByRole('button', { name: 'New exercise', exact: true }).click();

		const dialog = page.getByRole('dialog', { name: 'New exercise', exact: true });
		await expect(dialog).toBeVisible();

		await expectSubmitVisibleWithoutScrolling(dialog, 'Create exercise', 844);
		await expectMobileSheetStaysOpen(page, dialog, 'Unsaved routine exercise');

		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	});
});

test.describe('desktop (1280px)', () => {
	test.use({ viewport: { width: 1280, height: 720 } });

	test('Duplicate and Edit dialogs block outside click and Escape, pin Save and Discard/Cancel, and close deliberately', async ({
		page,
		userData
	}) => {
		const exercise = await seedExerciseAndRoutine(userData.userId);
		await page.goto(`/exercises/${exercise.id}`);

		// Duplicate dialog
		await page.getByLabel('exercise-options').click();
		await page.getByRole('menuitem', { name: 'Duplicate' }).click();
		const dup = page.getByRole('dialog', { name: 'Duplicate exercise', exact: true });
		await expect(dup).toBeVisible();
		await expectSubmitVisibleWithoutScrolling(dup, 'Save', 720);
		await expectSubmitVisibleWithoutScrolling(dup, 'Discard', 720);

		const dupName = dup.getByLabel('Name', { exact: true });
		await dupName.fill('Desktop draft');
		await page.mouse.click(10, 10);
		await dupName.focus();
		await page.keyboard.press('Escape');
		await expect(dup).toBeVisible();
		await expect(dupName).toHaveValue('Desktop draft');

		await dup.getByRole('button', { name: 'Discard', exact: true }).click();
		await expect(dup).toHaveCount(0);

		// Edit dialog
		await page.getByLabel('exercise-options').click();
		await page.getByRole('menuitem', { name: 'Edit' }).click();
		const edit = page.getByRole('dialog', { name: 'Edit exercise', exact: true });
		await expect(edit).toBeVisible();
		await expectSubmitVisibleWithoutScrolling(edit, 'Save', 720);
		await expectSubmitVisibleWithoutScrolling(edit, 'Cancel', 720);

		const editName = edit.getByLabel('Name', { exact: true });
		await editName.fill('Desktop edit draft');
		await page.mouse.click(10, 10);
		await editName.focus();
		await page.keyboard.press('Escape');
		await expect(edit).toBeVisible();
		await expect(editName).toHaveValue('Desktop edit draft');

		await edit.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(edit).toHaveCount(0);
	});
});

async function waitForPopupsClosed(page: Page) {
	await expect(page.getByRole('menu')).toHaveCount(0);
	await expect(page.getByRole('listbox')).toHaveCount(0);
}

/** Asserts an element is visible inside both the viewport and its scrollable dialog body */
async function expectInScrollViewport(dialog: Locator, target: Locator, viewportHeight: number, label: string) {
	await expect(target, label).toBeVisible();
	const scrollContainer = dialog.locator('form').locator('..');
	const [targetBox, containerBox] = await Promise.all([target.boundingBox(), scrollContainer.boundingBox()]);
	expect(targetBox, `${label} boundingBox`).not.toBeNull();
	expect(containerBox, `${label} scroll container boundingBox`).not.toBeNull();
	const visibleTop = Math.max(0, containerBox!.y);
	const visibleBottom = Math.min(viewportHeight, containerBox!.y + containerBox!.height);
	expect(targetBox!.y, `${label} top in view`).toBeGreaterThanOrEqual(visibleTop - 1);
	expect(targetBox!.y + targetBox!.height, `${label} bottom in view`).toBeLessThanOrEqual(visibleBottom + 1);
}

// On touch screens, melt-ui hands the tap's click event to the parent sheet's onOutsideClick handler;
// calling event.preventDefault() there cancels the Create exercise button's form submit.
test.describe('mobile touch (390px)', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('Quick add: real touch taps pick muscle group, ignore backdrop tap, save New exercise, and still allow outside tap on Add exercises afterwards', async ({
		page
	}) => {
		await page.goto('/workouts');
		await page.getByLabel('create-workout').tap();
		await page.getByPlaceholder('Type here').fill('80');
		if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) await pickRoutine(page, 'Blank workout');
		await page.getByRole('button', { name: 'Next' }).tap();
		await page.waitForURL(/\/workouts\/manage\/exercises/);

		await page.getByLabel('add-exercise').tap();
		const sheet = page.getByRole('dialog').filter({ hasText: 'Add exercises' });
		await sheet.getByRole('button', { name: 'New exercise', exact: true }).tap();

		const form = page.getByRole('dialog', { name: 'New exercise', exact: true });
		await expect(form).toBeVisible();
		await expect(form).toHaveAttribute('data-vaul-drawer-visible', 'true');
		await form.getByLabel('Name', { exact: true }).fill('Wall balls');

		// Tap the portalled muscle-group Select (the case onOutsideClick was originally added for)
		await form.getByRole('combobox', { name: 'Primary muscle group', exact: true }).tap();
		await page.getByRole('option', { name: 'Chest', exact: true }).tap();
		await waitForPopupsClosed(page);
		await expect(form.getByRole('combobox', { name: 'Primary muscle group', exact: true })).toContainText('Chest');

		// Tapping the dimmed backdrop above the form must keep it open with typed values intact
		const formBox = await form.boundingBox();
		expect(formBox).not.toBeNull();
		await page.touchscreen.tap(195, Math.max(8, Math.floor(formBox!.y / 2)));
		await page.waitForTimeout(600);
		await expect(form).toBeVisible();
		await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Wall balls');

		// Tapping Create exercise must actually submit and save
		await waitForPopupsClosed(page);
		await form.getByRole('button', { name: 'Create exercise', exact: true }).tap();
		await expect(page.getByText('Exercise created', { exact: true })).toBeVisible();
		await expect(form).toHaveCount(0);
		await expect(sheet.getByRole('checkbox', { name: 'Wall balls', exact: true })).toBeChecked();

		// Once New exercise closes, QuickAddSheet flips closeOnOutsideClick back to true, which re-runs
		// melt-ui's useModal (it re-registers the modal after a 100ms sleep). Tap in the top-left backdrop
		// margin (away from the centered toast) until the sheet closes.
		await expect(page.locator('[data-vaul-overlay]')).toHaveCount(0);
		await expect(sheet.getByTestId('quick-add-list')).toBeFocused();
		await expect(async () => {
			await page.touchscreen.tap(8, 8);
			await expect(sheet).toHaveCount(0, { timeout: 500 });
		}).toPass();
	});

	test('Routine drawer: real touch taps pick muscle group and save New exercise', async ({ page, userData }) => {
		await seedExerciseAndRoutine(userData.userId);
		await page.goto('/exercise-splits/edit?routine=Pull%20A');
		await page.getByLabel('add-exercise').tap();
		await openExercisePicker(page);
		await page.getByRole('button', { name: 'New exercise', exact: true }).tap();

		const form = page.getByRole('dialog', { name: 'New exercise', exact: true });
		await expect(form).toBeVisible();
		await form.getByLabel('Name', { exact: true }).fill('Cable pullover');
		await form.getByRole('combobox', { name: 'Primary muscle group', exact: true }).tap();
		await page.getByRole('option', { name: 'Lats', exact: true }).tap();
		// The background exercise picker keeps its own listbox mounted; wait for the Select dropdown itself to detach
		await expect(page.getByRole('menu')).toHaveCount(0);
		await expect(page.getByRole('option', { name: 'Lats', exact: true })).toHaveCount(0);
		await form.getByRole('button', { name: 'Create exercise', exact: true }).tap();

		await expect(form).toHaveCount(0);
		await expect(page.getByLabel('Pick an exercise')).toHaveText('Cable pullover');
	});

	for (const surface of ['Quick add', 'Exercises page'] as const) {
		test(`${surface}: tapping Save scrolls off-screen validation errors into view and sends no create request`, async ({
			page
		}) => {
			let createRequests = 0;
			await page.route('**/trpc/exercises.create*', (route) => {
				createRequests++;
				return route.continue();
			});

			if (surface === 'Quick add') {
				await page.goto('/workouts');
				await page.getByLabel('create-workout').tap();
				await page.getByPlaceholder('Type here').fill('80');
				if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) await pickRoutine(page, 'Blank workout');
				await page.getByRole('button', { name: 'Next' }).tap();
				await page.waitForURL(/\/workouts\/manage\/exercises/);
				await page.getByLabel('add-exercise').tap();
				const sheet = page.getByRole('dialog').filter({ hasText: 'Add exercises' });
				await sheet.getByRole('button', { name: 'New exercise', exact: true }).tap();
			} else {
				await page.goto('/exercises');
				await page.getByRole('button', { name: 'New exercise', exact: true }).tap();
			}

			const form = page.getByRole('dialog', { name: 'New exercise', exact: true });
			await expect(form).toBeVisible();
			await expect(form).toHaveAttribute('data-vaul-drawer-visible', 'true');

			// Pick a muscle group so Create exercise is enabled
			await form.getByRole('combobox', { name: 'Primary muscle group', exact: true }).tap();
			await page.getByRole('option', { name: 'Chest', exact: true }).tap();
			await waitForPopupsClosed(page);

			const scrollContainer = form.locator('form').locator('..');

			// Case A: Name is only spaces — scroll to bottom so Name is off-screen, tap Save
			await form.getByLabel('Name', { exact: true }).fill('   ');
			await scrollContainer.evaluate((el) => {
				el.scrollTop = el.scrollHeight;
			});
			await waitForPopupsClosed(page);
			await form.getByRole('button', { name: 'Create exercise', exact: true }).tap();
			await expectInScrollViewport(form, form.getByText('Enter a name', { exact: true }), 844, 'Enter a name');
			expect(createRequests).toBe(0);

			// Case B: Machine on (Weights, no weights added) — scroll to bottom, tap Save
			await form.getByLabel('Name', { exact: true }).fill('Chest press machine');
			await form.locator('#exercise-form-machine').tap();
			await scrollContainer.evaluate((el) => {
				el.scrollTop = el.scrollHeight;
			});
			await waitForPopupsClosed(page);
			await form.getByRole('button', { name: 'Create exercise', exact: true }).tap();
			await expectInScrollViewport(
				form,
				form.getByText("Add the machine's weights", { exact: true }),
				844,
				"Add the machine's weights"
			);
			expect(createRequests).toBe(0);
		});
	}
});
