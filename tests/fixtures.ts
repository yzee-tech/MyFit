import { test as baseTest, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import path from 'path';
import type { UserData } from './global-setup';
import { startUiCapture, attachFailedUiState } from './diagnostics/ui-state';

dotenv.config();
const prisma = new PrismaClient();

export async function deleteUserData(userId: string) {
	await prisma.mesocycle.deleteMany({ where: { userId } });
	await prisma.exerciseSplit.deleteMany({ where: { userId } });
	await prisma.workout.deleteMany({ where: { userId } });
	await prisma.exercise.deleteMany({ where: { userId } });
	await prisma.weightSet.deleteMany({ where: { userId } });
	// Back to the defaults (as a new user has no settings): a test that changes the home unit or
	// welcome back would otherwise leave it changed for the next test
	await prisma.userSettings.deleteMany({ where: { userId } });
}

export * from '@playwright/test';
export const test = baseTest.extend<{ autoTestFixture: string }, { workerStorageState: string; userData: UserData }>({
	// Use the same storage state for all tests in this worker.
	storageState: ({ workerStorageState }, use) => use(workerStorageState),
	userData: [
		// eslint-disable-next-line no-empty-pattern
		async ({}, use) => {
			// Use parallelIndex as a unique identifier for each worker.
			const userData = JSON.parse(process.env.TEST_USERS_DATA as string)[test.info().parallelIndex];
			await use(userData);
		},
		{ scope: 'worker' }
	],

	// Authenticate once per worker with a worker-scoped fixture.
	workerStorageState: [
		async ({ browser, userData }, use) => {
			const { userId, sessionToken } = userData;

			// Use parallelIndex as a unique identifier for each worker.
			const id = test.info().parallelIndex;
			const fileName = path.resolve(test.info().project.outputDir, `.auth/${id}.json`);

			// Important: make sure we authenticate in a clean environment by unsetting storage state.
			const page = await browser.newPage({
				storageState: {
					origins: [
						{ origin: 'http://localhost:4173', localStorage: [{ name: 'myfit_terms_accepted', value: 'true' }] }
					],
					cookies: []
				}
			});

			// Perform authentication steps. Just set a test user's cookie.
			await page.context().addCookies([
				{
					name: 'authjs.session-token',
					value: sessionToken,
					path: '/',
					domain: 'localhost'
				}
			]);
			// Wait until the page receives the cookies.
			// Reload to get user info
			await page.reload();
			await page.goto('localhost:4173/profile');
			await expect(page.getByRole('main')).toContainText(userId);
			// End of authentication steps.

			await page.context().storageState({ path: fileName });
			await page.close();
			await use(fileName);
		},
		{ scope: 'worker' }
	],

	page: async ({ page }, use, testInfo) => {
		const rawOffset = process.env.TEST_CLOCK_OFFSET_MS;
		const offsetMs =
			process.env.TEST_CLOCK_DATE !== 'off' && rawOffset !== undefined && rawOffset !== '' ? Number(rawOffset) : null;
		if (offsetMs !== null && Number.isFinite(offsetMs)) {
			// Match the server's pinned clock; per-test page.clock.install / setFixedTime runs after and overrides this
			await page.addInitScript((shiftMs: number) => {
				const RealDate = window.Date;
				const ShiftedDate: DateConstructor = new Proxy(RealDate, {
					construct(target, args, newTarget): Date {
						const effectiveNewTarget = newTarget === ShiftedDate ? target : newTarget;
						if (args.length === 0) {
							return Reflect.construct(target, [target.now() + shiftMs], effectiveNewTarget) as Date;
						}
						return Reflect.construct(target, args, effectiveNewTarget) as Date;
					},
					apply(target) {
						return new target(target.now() + shiftMs).toString();
					},
					get(target, prop, receiver) {
						if (prop === 'now') return () => target.now() + shiftMs;
						return Reflect.get(target, prop, receiver);
					}
				});
				window.Date = ShiftedDate;
			}, offsetMs);
		}
		const capture = /(?:cardio|exercises)\.spec\.ts$/.test(testInfo.file);
		if (capture) await startUiCapture(page);
		await use(page);
		if (capture) await attachFailedUiState(page, testInfo);
	},

	autoTestFixture: [
		async ({ userData }, use) => {
			// Clear user data for each test, once before each test should be enough
			await deleteUserData(userData.userId);
			await use('autoTestFixture');
		},
		{ scope: 'test', auto: true }
	]
});
