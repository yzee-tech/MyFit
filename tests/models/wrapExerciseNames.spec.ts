import { test, expect, type Locator, type Page } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import { pickRoutine } from './commonFunctions';

const prisma = new PrismaClient();

// Mobile phone width: a long exercise name (59 characters) must wrap across lines on every screen that shows it, never be cut off with an ellipsis or push the page sideways
test.use({ viewport: { width: 390, height: 844 } });

const LONG_NAME = 'Machine rear delt reverse fly with extra long cable handles';
const LONG_NAME_ALT = 'Machine rear delt reverse fly with extra long rope handles';

async function expectWrappedAndUnclipped(locator: Locator, label: string) {
	await expect(locator, label).toBeVisible();
	const metrics = await locator.evaluate((el) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		const fontSize = parseFloat(style.fontSize) || 16;
		const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.2;
		return {
			scrollWidth: el.scrollWidth,
			clientWidth: el.clientWidth,
			height: rect.height,
			lineHeight,
			textOverflow: style.textOverflow,
			whiteSpace: style.whiteSpace,
			pageOverflow: document.documentElement.scrollWidth - window.innerWidth
		};
	});
	expect(metrics.textOverflow, `${label}: textOverflow`).not.toBe('ellipsis');
	expect(metrics.whiteSpace, `${label}: whiteSpace`).not.toBe('nowrap');
	expect(metrics.scrollWidth, `${label}: scrollWidth <= clientWidth`).toBeLessThanOrEqual(metrics.clientWidth + 1);
	expect(metrics.height, `${label}: wrapped onto 2+ lines`).toBeGreaterThan(metrics.lineHeight * 1.4);
	expect(metrics.pageOverflow, `${label}: no horizontal page overflow`).toBeLessThanOrEqual(1);
}

let seeded: { exerciseId: string; workoutId: string };

test.beforeEach(async ({ userData }) => {
	const { userId } = userData;
	// Two long-named exercises, one routine with the first, one past workout with it
	const exercise = await prisma.exercise.create({
		data: { userId, name: LONG_NAME, targetMuscleGroup: 'RearDelts', levelsFrom: 1, levelsTo: 16 }
	});
	await prisma.exercise.create({ data: { userId, name: LONG_NAME_ALT, targetMuscleGroup: 'RearDelts' } });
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
							name: LONG_NAME,
							targetMuscleGroup: 'RearDelts',
							sets: 2,
							setType: 'Straight',
							repRangeStart: 12,
							repRangeEnd: 15
						}
					}
				}
			}
		}
	});
	const startedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
	const workout = await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt,
			endedAt: new Date(startedAt.getTime() + 45 * 60 * 1000),
			routineName: 'Pull A',
			workoutExercises: {
				create: {
					exerciseIndex: 0,
					exerciseId: exercise.id,
					name: LONG_NAME,
					targetMuscleGroup: 'RearDelts',
					setType: 'Straight',
					repRangeStart: 12,
					repRangeEnd: 15,
					weightUnit: 'LEVEL',
					sets: { create: [{ setIndex: 0, reps: 14, load: 8, RIR: 2, skipped: false }] }
				}
			}
		}
	});
	seeded = { exerciseId: exercise.id, workoutId: workout.id };
});

/** Starts a workout from the seeded routine, as a person does, and lands on its exercises */
async function startWorkoutFromRoutine(page: Page) {
	await page.goto('/workouts');
	await page.getByLabel('create-workout').click();
	await page.getByPlaceholder('Type here').fill('80');
	await pickRoutine(page, 'Pull A');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
}

test('exercise detail page', async ({ page }) => {
	await page.goto(`/exercises/${seeded.exerciseId}`);
	await expectWrappedAndUnclipped(page.getByRole('heading', { name: LONG_NAME, level: 2 }), 'Exercise detail');
});

test('stats: exercise progression chart header', async ({ page }) => {
	await page.goto(`/stats?exercise=${encodeURIComponent(LONG_NAME)}`);
	await expectWrappedAndUnclipped(page.locator('h3').filter({ hasText: LONG_NAME }).first(), 'Stats chart header');
});

test('past workout card', async ({ page }) => {
	await page.goto(`/workouts/${seeded.workoutId}`);
	// The workout page opens on Basics; its exercises are on their own tab
	await page.getByRole('tab', { name: 'Exercises' }).click();
	await expectWrappedAndUnclipped(page.getByText(LONG_NAME, { exact: true }).first(), 'Past workout card');
});

test('routine editor card', async ({ page }) => {
	await page.goto('/exercise-splits/edit?routine=Pull%20A');
	await expectWrappedAndUnclipped(page.getByText(LONG_NAME, { exact: true }).first(), 'Routine editor card');
});

test('live workout card', async ({ page }) => {
	await startWorkoutFromRoutine(page);
	await expectWrappedAndUnclipped(page.getByText(LONG_NAME, { exact: true }).first(), 'Live workout card');
});

test('quick-add sheet row', async ({ page }) => {
	await startWorkoutFromRoutine(page);
	await page.getByLabel('add-exercise').click();
	const sheet = page.getByRole('dialog').filter({ hasText: 'Add exercises' });
	await expectWrappedAndUnclipped(sheet.getByText(LONG_NAME_ALT, { exact: true }), 'Quick-add sheet row');
});
