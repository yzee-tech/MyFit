import { test, expect } from '../fixtures';
import { PrismaClient } from '@prisma/client';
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

const cell = (page: import('@playwright/test').Page, day: string) => page.getByLabel(day, { exact: true });

test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: DATES.now });
});

test('the activity graph puts a workout on its own day, also seen late in the evening west of UTC', async ({
	page,
	userData
}) => {
	// Mid-day in Los Angeles on today's local day: seen at 8/9 pm there, UTC says it is already tomorrow
	await seedWorkout(userData.userId, DATES.sameDayMorning);
	// Late evening in Los Angeles on yesterday's local day (already the next day in UTC)
	await seedWorkout(userData.userId, DATES.prevDayEvening);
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

test('the activity graph reaches its first week: the oldest cells show their workouts', async ({ page, userData }) => {
	// The grid starts on the Sunday of the week 364 days back: noon in Los Angeles on that first cell
	// is 365 to 371 days before today (a 365-day fetch left it out; the 372-day window keeps it)
	await seedWorkout(userData.userId, DATES.oldestCellWorkout);
	await page.goto('/profile');

	await cell(page, DATES.oldestCell.cellLabel).click();
	await expect(page.getByText(`1 workout on ${DATES.oldestCell.popoverDate}`)).toBeVisible();
});

test('the activity graph cells are single buttons, and the Sets count leaves out skipped sets', async ({
	page,
	userData
}) => {
	const workout = await seedWorkout(userData.userId, DATES.sameDayMorning);
	await prisma.workoutExercise.create({
		data: {
			workoutId: workout.id,
			exerciseIndex: 0,
			name: 'Bench press',
			targetMuscleGroup: 'Chest',
			setType: 'Straight',
			repRangeStart: 5,
			repRangeEnd: 10,
			sets: {
				create: [
					{ setIndex: 0, reps: 8, load: 60, RIR: 2, skipped: false },
					{ setIndex: 1, reps: 8, load: 60, RIR: 2, skipped: false },
					{ setIndex: 2, reps: 8, load: 60, RIR: 2, skipped: true }
				]
			}
		}
	});
	await page.goto('/profile');
	await expect(cell(page, DATES.today.cellLabel)).toBeVisible();

	// A button inside a button is invalid HTML: none of the cells is one
	await expect(page.locator('button button')).toHaveCount(0);
	await expect(page.locator(`button[aria-label="${DATES.today.cellLabel}"]`)).toHaveCount(1);

	const sets = page.locator('div.grid-cols-3 > div').filter({ hasText: 'Sets' });
	await expect(sets).toHaveText(/^\s*Sets\s*2\s*$/);
});
