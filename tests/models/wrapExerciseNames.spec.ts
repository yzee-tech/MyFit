import { test, expect, type Locator } from '../fixtures';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Mobile phone width: long exercise names must wrap cleanly across all 6 screens without clipping or horizontal overflow
test.use({ viewport: { width: 390, height: 844 } });

const LONG_NAME = 'Single-arm seated machine rear delt reverse fly (unilateral)';
const LONG_NAME_ALT = 'Single-arm seated machine rear delt reverse fly (bilateral)';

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

test('long exercise names wrap cleanly at 390px on detail, stats, workout, routine, and quick-add screens', async ({
	page,
	userData
}) => {
	const { userId } = userData;

	// Seed two long-named exercises, one routine, and one past workout
	const [exercise] = await Promise.all([
		prisma.exercise.create({
			data: {
				userId,
				name: LONG_NAME,
				targetMuscleGroup: 'RearDelts',
				levelsFrom: 1,
				levelsTo: 16
			}
		}),
		prisma.exercise.create({
			data: {
				userId,
				name: LONG_NAME_ALT,
				targetMuscleGroup: 'RearDelts'
			}
		})
	]);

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
					sets: {
						create: [{ setIndex: 0, reps: 14, load: 8, RIR: 2, skipped: false }]
					}
				}
			}
		}
	});

	// 1. Exercise detail page (Option B heading)
	await page.goto(`/exercises/${exercise.id}`);
	await expectWrappedAndUnclipped(page.getByRole('heading', { name: LONG_NAME, level: 2 }), 'Exercise detail');

	// 2. Stats -> Exercise progression chart header
	await page.goto(`/stats?exercise=${encodeURIComponent(LONG_NAME)}`);
	await expectWrappedAndUnclipped(page.locator('h3').filter({ hasText: LONG_NAME }).first(), 'Stats chart header');

	// 3. Past workout detail card (page opens on Basics tab; switch to Exercises)
	await page.goto(`/workouts/${workout.id}`);
	await page.getByRole('tab', { name: 'Exercises' }).click();
	await expectWrappedAndUnclipped(page.getByText(LONG_NAME, { exact: true }).first(), 'Past workout card');

	// 4. Routine editor card
	await page.goto('/exercise-splits/edit?routine=Pull%20A');
	await expectWrappedAndUnclipped(page.getByText(LONG_NAME, { exact: true }).first(), 'Routine editor card');

	// 5. Live workout exercise card
	await page.goto('/workouts/manage/exercises?routine=Pull%20A&userBodyweight=80');
	await expectWrappedAndUnclipped(page.getByText(LONG_NAME, { exact: true }).first(), 'Live workout card');

	// 6. Quick-add sheet row
	await page.getByRole('button', { name: 'Add exercise' }).click();
	const quickAddRow = page.getByRole('checkbox', { name: LONG_NAME_ALT });
	await expectWrappedAndUnclipped(quickAddRow.getByText(LONG_NAME_ALT, { exact: true }), 'Quick-add sheet row');
});
