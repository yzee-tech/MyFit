import { test, expect, type Page } from '../fixtures';
import { PrismaClient } from '@prisma/client';
import { createId } from '@paralleldrive/cuid2';
import { request as playwrightRequest } from '@playwright/test';
import { createExercises, pickRoutine, quickAdd } from './commonFunctions';

const prisma = new PrismaClient();

/**
 * A workout saved with no signal waits on the phone and is sent when the app can: saved offline, sent once when
 * the connection is back (also when the answer was lost), told apart from a lapsed sign-in, shown on the
 * Workouts list with Retry, Discard and Copy details, sent before the next workout starts, and asked about
 * before signing out. The phone's storage is read and written by the tests directly
 */

const OUTBOX = 'workoutOutbox:v1';
const CREATE = /\/trpc\/workouts\.create/;

/** A blank workout of one set of Dumbbell press, done and sitting on the finish page */
async function finishPageWithOneSet(page: Page) {
	await page.goto('/workouts');
	await page.getByLabel('create-workout').click();
	await page.getByPlaceholder('Type here').fill('80');
	if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) await pickRoutine(page, 'Blank workout');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
	await quickAdd(page, ['Dumbbell press']);
	const id = 'Dumbbell\\ press';
	await page.locator(`[id="${id}-set-1-reps"]`).fill('10');
	await page.locator(`[id="${id}-set-1-load"]`).fill('30');
	await page.locator(`[id="${id}-set-1-RIR"]`).fill('2');
	await page.getByTestId('Dumbbell press-set-1-action').click();
	await expect(page.getByTestId('Dumbbell press-set-1-action')).toHaveAttribute('aria-checked', 'true');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
}

const press = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const outboxOf = (page: Page) =>
	page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as Record<string, unknown>[], OUTBOX);
const savedWorkouts = (userId: string) => prisma.workout.findMany({ where: { userId }, orderBy: { startedAt: 'asc' } });

/** A waiting entry as the phone would have stored it, for tests that start from a list already there */
function waitingEntry(userId: string, extra: Record<string, unknown> = {}, requestExtra: Record<string, unknown> = {}) {
	const clientId = createId();
	const startedAt = new Date(Date.now() - 3 * 3600000).toISOString();
	return {
		clientId,
		userId,
		queuedAt: startedAt,
		label: 'Evening workout',
		state: 'waiting',
		attempts: 0,
		lastAttemptAt: null,
		lastError: null,
		request: {
			clientId,
			timeZone: 'UTC',
			workoutData: {
				startedAt,
				endedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
				routineName: null,
				userBodyweight: 80,
				countsForProgression: true
			},
			workoutExercises: [
				{
					name: 'Dumbbell press',
					targetMuscleGroup: 'Chest',
					customMuscleGroup: null,
					bodyweightFraction: null,
					setType: 'Straight',
					repRangeStart: 8,
					repRangeEnd: 12,
					weightUnit: 'KG',
					exerciseIndex: 0
				}
			],
			workoutExercisesSets: [[{ setIndex: 0, reps: 10, load: 30, RIR: 2, skipped: false }]],
			workoutExercisesMiniSets: [[[]]],
			...requestExtra
		},
		...extra
	};
}

async function seedOutbox(page: Page, entries: Record<string, unknown>[]) {
	await page.addInitScript(
		({ key, value }) => {
			// Once: a reload must not put it back
			if (!sessionStorage.getItem('seededOutbox')) {
				localStorage.setItem(key, JSON.stringify(value));
				sessionStorage.setItem('seededOutbox', 'yes');
			}
		},
		{ key: OUTBOX, value: entries }
	);
}

test.beforeEach(async ({ userData }) => {
	await prisma.workout.deleteMany({ where: { userId: userData.userId } });
	await createExercises(userData.userId, [{ name: 'Dumbbell press', targetMuscleGroup: 'Chest' }]);
});

test('saved with no connection: kept on the phone and said so, then sent once when the connection is back', async ({
	page,
	context,
	userData
}) => {
	await finishPageWithOneSet(page);
	await context.setOffline(true);
	await press(page).click();
	// This page stays (the Workouts list needs the server) and says where the workout is
	await expect(page.getByTestId('saved-on-phone')).toContainText('kept on this phone');
	await expect(page.getByRole('status').filter({ hasText: 'Saved on this phone' }).first()).toBeVisible();
	await expect(page).toHaveURL(/\/workouts\/manage\/overview/);
	// Nothing on the server; one on the phone's list, and the workout in progress is gone
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
	const waiting = await outboxOf(page);
	expect(waiting).toHaveLength(1);
	expect(await page.evaluate(() => localStorage.getItem('workoutRunes'))).toMatch(/"workoutData":null/);
	await expect(page.getByTestId('outbox-bar-text')).toHaveText('1 workout waiting to send');

	// The connection is back: sent by itself
	await context.setOffline(false);
	await expect(page.getByRole('status').filter({ hasText: 'Workout sent' })).toBeVisible({ timeout: 15000 });
	await expect(page.getByTestId('saved-on-phone')).toContainText('It reached your account');
	expect(await outboxOf(page)).toEqual([]);
	const saved = await savedWorkouts(userData.userId);
	expect(saved).toHaveLength(1);
	expect(saved[0].id).toBe((waiting[0] as { clientId: string }).clientId);
	// Its length is the phone's: from the start to the last ticked set, not to the moment it was sent
	expect(saved[0].endedAt.getTime() - saved[0].startedAt.getTime()).toBeLessThan(60 * 60 * 1000);
	// On the Workouts list as any other, with no offer of "Save as routine" from a send in the background
	await page.getByRole('button', { name: 'Back to workouts' }).click();
	await page.waitForURL('/workouts');
	await expect(page.getByTestId('outbox-card')).toHaveCount(0);
	await expect(page.getByTestId('workout-name')).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'Save as routine' })).toHaveCount(0);
});

/** Kept on the phone, with the app unable to send it: online again, but every send is refused on the way */
async function keptAndStuck(page: Page, context: import('@playwright/test').BrowserContext) {
	await finishPageWithOneSet(page);
	await context.setOffline(true);
	await press(page).click();
	await expect(page.getByTestId('saved-on-phone')).toContainText('kept on this phone');
	await page.route(CREATE, (route) => route.abort());
	await context.setOffline(false);
	return ((await outboxOf(page))[0] as { clientId: string }).clientId;
}

/** What another tab does to the waiting list (it sent or discarded the workout): the list is emptied and this tab hears of it */
const emptiedInAnotherTab = (page: Page) =>
	page.evaluate((key) => {
		localStorage.setItem(key, '[]');
		window.dispatchEvent(new StorageEvent('storage', { key }));
	}, OUTBOX);

test('kept on the phone, then its date refused when sent: the finish screen says it was not sent and how to fix it', async ({
	page,
	context,
	userData
}) => {
	await finishPageWithOneSet(page);
	await context.setOffline(true);
	await press(page).click();
	await expect(page.getByTestId('saved-on-phone')).toContainText('kept on this phone');
	const message =
		"This workout's start time is more than an hour from now. Check its date and time, and your phone's clock, then try again.";
	await page.route(CREATE, (route) =>
		route.fulfill({
			status: 422,
			contentType: 'application/json',
			body: JSON.stringify({
				error: {
					json: { message, code: -32022, data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422, futureTime: 'start' } }
				}
			})
		})
	);
	await context.setOffline(false);
	await expect.poll(async () => ((await outboxOf(page))[0] as { state?: string } | undefined)?.state).toBe('refused');
	const card = page.getByTestId('saved-on-phone');
	await expect(page.getByRole('heading', { name: "Couldn't be sent" })).toBeVisible();
	await expect(card).toContainText(message);
	await expect(card).toContainText('Fix date and time');
	await expect(card).not.toContainText("when you're back online");
	await expect(card.getByRole('button', { name: 'Send now' })).toHaveCount(0);
	await expect(page.getByText("Saved on this phone. It will be sent when you're back online.")).toHaveCount(0);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
	// Reloaded, the screen no longer knows which workout it was: it tells the queue as it is, and the only one left
	// needs fixing, so nothing is promised and Send now is gone
	await page.reload();
	await expect(page.getByRole('heading', { name: "Couldn't be sent" })).toBeVisible();
	await expect(card).toContainText('1 workout on this phone needs your attention');
	await expect(card).not.toContainText("when you're back online");
	await expect(card.getByRole('button', { name: 'Send now' })).toHaveCount(0);
});

test('reloaded with a mixed queue: ready, waiting for sign-in and refused workouts are told apart', async ({
	page,
	userData
}) => {
	const sendable = waitingEntry(userData.userId);
	const signIn = waitingEntry(userData.userId, { state: 'signIn', attempts: 1, lastError: 'Sign in to send it' });
	const refused = waitingEntry(userData.userId, {
		state: 'refused',
		attempts: 1,
		lastError: 'The workout is dated in the future',
		fixTimes: true
	});
	await seedOutbox(page, [sendable, signIn, refused]);
	// The server can't be reached at first; the sign-in one is refused for its sign-in whenever it is tried
	let serverDown = true;
	await page.route(CREATE, (route) => {
		if (route.request().postData()?.includes(signIn.clientId)) {
			return route.fulfill({
				status: 401,
				contentType: 'application/json',
				body: JSON.stringify({
					error: { json: { message: 'Not logged in', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }
				})
			});
		}
		return serverDown ? route.abort() : route.continue();
	});
	await page.goto('/workouts/manage/overview');
	const card = page.getByTestId('saved-on-phone');
	await expect(page.getByRole('heading', { name: 'Saved on this phone' })).toBeVisible();
	await expect(card).toContainText("1 workout kept on this phone will be sent when you're back online");
	await expect(card).toContainText('1 workout is waiting for sign-in');
	await expect(card).toContainText('1 workout needs your attention');
	await expect(card.getByRole('button', { name: 'Send now' })).toBeVisible();
	await expect(page.getByTestId('outbox-bar-send')).toBeVisible();
	await expect(card.getByRole('link', { name: 'Sign in' })).toBeVisible();
	// The server answers again: the ready one goes, and the screen follows (the others stay as they were)
	serverDown = false;
	await card.getByRole('button', { name: 'Send now' }).click();
	await expect(page.getByRole('heading', { name: 'Waiting for sign-in' })).toBeVisible();
	await expect(card).toContainText('1 workout on this phone is waiting for sign-in');
	await expect(card).toContainText('1 workout needs your attention');
	await expect(card).not.toContainText("when you're back online");
	// Nothing ready is left: no Send now anywhere on the screen, the bar at the bottom included
	await expect(page.getByRole('button', { name: 'Send now' })).toHaveCount(0);
	await expect(card.getByRole('link', { name: 'Sign in' })).toBeVisible();
	expect(await savedWorkouts(userData.userId)).toHaveLength(1);
});

test('kept because the sign-in expired: it waits for sign-in, and signing in sends it once and clears the warning', async ({
	page,
	userData
}) => {
	await finishPageWithOneSet(page);
	await page.route(CREATE, (route) =>
		route.fulfill({
			status: 401,
			contentType: 'application/json',
			body: JSON.stringify({
				error: { json: { message: 'Not logged in', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }
			})
		})
	);
	await press(page).click();
	const card = page.getByTestId('saved-on-phone');
	await expect(page.getByRole('heading', { name: 'Waiting for sign-in' })).toBeVisible();
	await expect(card).toContainText('Sign in so MyFit can retry');
	// Signing in only lets MyFit try again (the server can still refuse it), so nothing promises it will be sent
	await expect(card).not.toContainText(/when you're back online|fix or discard|will be sent|once you're signed in/);
	await expect(page.getByText(/will be sent|can send it/)).toHaveCount(0);
	// Nothing is ready to send: no Send now on the screen, the bar at the bottom included
	await expect(page.getByRole('button', { name: 'Send now' })).toHaveCount(0);
	// The account is available again: signing in comes back here, and MyFit retries it
	await page.unroute(CREATE);
	await card.getByRole('link', { name: 'Sign in' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect.poll(async () => (await savedWorkouts(userData.userId)).length).toBe(1);
	await expect.poll(() => outboxOf(page)).toEqual([]);
	await expect(page.getByTestId('outbox-bar-text')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Waiting for sign-in' })).toHaveCount(0);
	expect(await savedWorkouts(userData.userId)).toHaveLength(1);
});

test('kept because the sign-in expired, then refused for its date after signing in: card and bar both say it was not sent', async ({
	page,
	userData
}) => {
	await finishPageWithOneSet(page);
	const fail = (status: number, json: Record<string, unknown>) =>
		page.route(CREATE, (route) =>
			route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { json } }) })
		);
	await fail(401, { message: 'Not logged in', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } });
	await press(page).click();
	const card = page.getByTestId('saved-on-phone');
	await expect(page.getByRole('heading', { name: 'Waiting for sign-in' })).toBeVisible();
	// Signed in again, the retry is refused for its date
	await page.unroute(CREATE);
	const message =
		"This workout's start time is more than an hour from now. Check its date and time, and your phone's clock, then try again.";
	await fail(422, {
		message,
		code: -32022,
		data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422, futureTime: 'start' }
	});
	await card.getByRole('link', { name: 'Sign in' }).click();
	await page.waitForURL(/\/workouts\/manage\/overview/);
	await expect.poll(async () => ((await outboxOf(page))[0] as { state?: string } | undefined)?.state).toBe('refused');
	await expect(page.getByRole('heading', { name: "Couldn't be sent" })).toBeVisible();
	await expect(card).toContainText('1 workout on this phone needs your attention');
	await expect(card).not.toContainText(/sign-in|back online/);
	await expect(card.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Send now' })).toHaveCount(0);
	await expect(page.getByTestId('outbox-bar-text')).toContainText('1 workout couldn’t be sent');
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
});

test('kept on the phone, then gone from it unconfirmed (discarded, or another tab still sending): never "sent", never "not sent"', async ({
	page,
	context,
	userData
}) => {
	const clientId = await keptAndStuck(page, context);
	// Another tab took it off the list: discarded, or its send is still on the way. The server doesn't have it yet
	const checked = page.waitForResponse((response) => response.url().includes('findById'));
	await emptiedInAnotherTab(page);
	await checked;
	const card = page.getByTestId('saved-on-phone');
	await expect(page.getByRole('heading', { name: 'No longer on this phone' })).toBeVisible();
	await expect(card).toContainText('Check your Workouts list');
	// The toast from when it was kept says it waits here: gone with the workout, not under the new heading
	await expect(page.getByText("Saved on this phone. It will be sent when you're back online.")).toHaveCount(0);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
	// The other tab's send lands after the check: the screen claimed nothing it now contradicts
	await prisma.workout.create({
		data: { id: clientId, userId: userData.userId, userBodyweight: 80, startedAt: new Date(), endedAt: new Date() }
	});
	await expect(card).not.toContainText(/isn't in your account|Not sent|reached your account/);
	await expect(page.getByRole('heading', { name: /Not sent|Workout sent/ })).toHaveCount(0);
});

test('kept on the phone, then gone from it: a lookup with no answer stops checking after the send timeout', async ({
	page,
	context
}) => {
	await page.clock.install();
	await keptAndStuck(page, context);
	await page.route(/findById/, () => {}); // never answered
	await emptiedInAnotherTab(page);
	const card = page.getByTestId('saved-on-phone');
	await expect(card).toContainText('Checking whether it reached your account');
	await page.clock.runFor(15000);
	await expect(card).toContainText('Check your Workouts list');
});

test('kept on the phone, then sent by another tab: the finish screen says it reached the account', async ({
	page,
	context,
	userData
}) => {
	const clientId = await keptAndStuck(page, context);
	// Another tab sent it: it is in the account under its own id, and gone from the list
	await prisma.workout.create({
		data: { id: clientId, userId: userData.userId, userBodyweight: 80, startedAt: new Date(), endedAt: new Date() }
	});
	await emptiedInAnotherTab(page);
	await expect(page.getByRole('heading', { name: 'Workout sent' })).toBeVisible();
	await expect(page.getByTestId('saved-on-phone')).toContainText('It reached your account');
});

test('the answer is lost on the way back: it is saved once, however many times it is sent', async ({
	page,
	userData
}) => {
	await finishPageWithOneSet(page);
	// The server gets the first request and saves the workout; the page never hears
	let first = true;
	await page.route(CREATE, async (route) => {
		if (!first) return route.continue();
		first = false;
		await route.fetch();
		await route.abort('connectionreset');
	});
	await press(page).click();
	await expect(page.getByTestId('saved-on-phone')).toBeVisible();
	// Sent by the app itself a few seconds later: the server answers "already saved", and the list is empty again
	await expect(page.getByRole('status').filter({ hasText: 'Workout sent' })).toBeVisible({ timeout: 20000 });
	expect(await outboxOf(page)).toEqual([]);
	expect(await savedWorkouts(userData.userId)).toHaveLength(1);
});

test('a lapsed sign-in is told apart from a crash: kept, marked "sign in to send", and not tried again by itself', async ({
	page,
	userData
}) => {
	await finishPageWithOneSet(page);
	let calls = 0;
	await page.route(CREATE, (route) => {
		calls++;
		return route.fulfill({
			status: 401,
			contentType: 'application/json',
			body: JSON.stringify({
				error: { json: { message: 'Not logged in', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }
			})
		});
	});
	await press(page).click();
	await expect(page.getByTestId('saved-on-phone')).toBeVisible();
	expect((await outboxOf(page))[0]).toMatchObject({ state: 'signIn' });
	await expect(page.getByTestId('outbox-bar-text')).toContainText('sign in to send');
	// The app opening tries it once more (still signed out); then it waits for the person, not for the timer
	await page.goto('/workouts');
	await expect(page.getByTestId('outbox-card-tag')).toHaveText('Sign in to send');
	await expect.poll(() => calls).toBe(2);
	await page.waitForTimeout(7000);
	expect(calls).toBe(2);
	expect((await outboxOf(page))[0]).toMatchObject({ state: 'signIn' });
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
});

test('a server that refuses the save leaves the workout open, as before: nothing is queued', async ({
	page,
	userData
}) => {
	await finishPageWithOneSet(page);
	await page.route(CREATE, (route) =>
		route.fulfill({
			status: 404,
			contentType: 'application/json',
			body: JSON.stringify({
				error: { json: { message: 'Block not found', code: -32004, data: { code: 'NOT_FOUND', httpStatus: 404 } } }
			})
		})
	);
	await press(page).click();
	await expect(page.getByRole('status').filter({ hasText: 'Block not found' })).toBeVisible();
	await expect(page).toHaveURL(/\/workouts\/manage\/overview/);
	expect(await outboxOf(page)).toEqual([]);
	expect(await page.evaluate(() => localStorage.getItem('workoutRunes'))).not.toMatch(/"workoutData":null/);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
});

test('a phone that won’t keep the waiting list: the workout stays open with the usual message, nothing is cleared', async ({
	page,
	context,
	userData
}) => {
	await page.addInitScript((key) => {
		const set = Storage.prototype.setItem;
		Storage.prototype.setItem = function (name: string, value: string) {
			if (name === key) throw new DOMException('full', 'QuotaExceededError');
			return set.call(this, name, value);
		};
	}, OUTBOX);
	await finishPageWithOneSet(page);
	await context.setOffline(true);
	await press(page).click();
	await expect(page.getByRole('status').filter({ hasText: "Couldn't save the workout" })).toBeVisible();
	await expect(page).toHaveURL(/\/workouts\/manage\/overview/);
	expect(await page.evaluate(() => localStorage.getItem('workoutRunes'))).not.toMatch(/"workoutData":null/);
	// Back online, the same Save works
	await context.setOffline(false);
	await press(page).click();
	await page.waitForURL('/workouts');
	expect(await savedWorkouts(userData.userId)).toHaveLength(1);
});

test('a workout in progress that is already on the list is dropped when the app opens: it is never in both places', async ({
	page,
	userData
}) => {
	const entry = waitingEntry(userData.userId);
	await finishPageWithOneSet(page);
	// The app was closed after the list was written and before the workout in progress was cleared
	await page.evaluate(
		({ key, value }) => {
			const state = JSON.parse(localStorage.getItem('workoutRunes')!);
			state.workoutData.clientId = value.clientId;
			localStorage.setItem('workoutRunes', JSON.stringify(state));
			localStorage.setItem(key, JSON.stringify([value]));
		},
		{ key: OUTBOX, value: entry }
	);
	await page.route(CREATE, (route) => route.abort('internetdisconnected'));
	await page.goto('/workouts');
	await expect(page.getByTestId('outbox-card')).toHaveCount(1);
	await expect(page.getByTestId('workout-panel')).toHaveCount(0);
	expect(await page.evaluate(() => localStorage.getItem('workoutRunes'))).toMatch(/"workoutData":null/);
});

test('a workout refused after it waited: its reason is shown, and Retry, Discard and Copy details work', async ({
	page,
	context,
	userData
}) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	// Its block is gone (the id is one that never existed): a retry saves it outside any block
	const gone = waitingEntry(
		userData.userId,
		{ state: 'refused', attempts: 1, lastError: 'This workout needs a newer version of the app' },
		{}
	);
	(gone.request.workoutData as Record<string, unknown>).workoutOfMesocycle = { mesocycle: { id: createId() } };
	(gone.request.workoutData as Record<string, unknown>).routineName = 'Pull A';
	gone.label = 'Pull A';
	const other = waitingEntry(userData.userId, { state: 'refused', attempts: 1, lastError: 'Block not found' });
	other.label = 'Pull B';
	(other.request.workoutData as Record<string, unknown>).routineName = 'Pull B';
	(other.request.workoutData as Record<string, unknown>).startedAt = new Date(Date.now() - 5 * 3600000).toISOString();
	await seedOutbox(page, [gone, other]);
	await page.goto('/workouts');

	const cards = page.getByTestId('outbox-card');
	await expect(cards).toHaveCount(2);
	// Oldest first
	await expect(cards.first().getByTestId('outbox-card-name')).toHaveText('Pull B');
	await expect(cards.first().getByTestId('outbox-card-tag')).toHaveText("Couldn't be sent");
	await expect(cards.first().getByTestId('outbox-card-reason')).toHaveText('Block not found');
	// Not retried by itself
	await page.waitForTimeout(800);
	expect(await outboxOf(page)).toHaveLength(2);

	// Copy details: a readable text on the clipboard
	await cards.first().getByRole('button', { name: 'Copy details' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
	const copied = await page.evaluate(() => navigator.clipboard.readText());
	expect(copied).toContain('Pull B,');
	expect(copied).toContain('Dumbbell press\n  1: 10 x 30 kg, RIR 2');

	// Discard asks first; Cancel keeps it
	await cards.first().getByRole('button', { name: 'Discard' }).click();
	await expect(page.getByRole('dialog')).toContainText('was never saved to your account');
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(await outboxOf(page)).toHaveLength(2);
	await cards.first().getByRole('button', { name: 'Discard' }).click();
	await page.getByTestId('outbox-discard-confirm').click();
	await expect(cards).toHaveCount(1);
	expect(await outboxOf(page)).toHaveLength(1);

	// Retry: its block is gone, so it is saved outside any block and the person is told
	await cards.first().getByRole('button', { name: 'Retry' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'was saved outside its block' })).toBeVisible();
	await expect(cards).toHaveCount(0);
	const saved = await savedWorkouts(userData.userId);
	expect(saved).toHaveLength(1);
	expect(saved[0].routineName).toBe('Pull A');
	expect(await prisma.workoutOfMesocycle.count({ where: { workoutId: saved[0].id } })).toBe(0);
});

test('a waiting workout refused for a time in the future: Fix date and time corrects it on the phone and sends it', async ({
	page,
	userData
}) => {
	// Stamped by a phone clock set hours ahead
	const ahead = waitingEntry(userData.userId);
	const start = new Date(Date.now() + 3 * 3600000);
	(ahead.request.workoutData as Record<string, unknown>).startedAt = start.toISOString();
	// 45 minutes 30 seconds long: fixing only its date and time must keep that to the second
	const length = 45 * 60000 + 30000;
	(ahead.request.workoutData as Record<string, unknown>).endedAt = new Date(start.getTime() + length).toISOString();
	await seedOutbox(page, [ahead]);
	await page.goto('/workouts');

	// Sent when the app opens and refused: kept, with the time to fix and a way to fix it (Retry would send the same time)
	const card = page.getByTestId('outbox-card');
	await expect(card.getByTestId('outbox-card-reason')).toContainText('start time');
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
	await card.getByRole('button', { name: 'Fix date and time' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Length (min)')).toHaveValue('45');
	const yesterday = await page.evaluate(() => {
		const date = new Date(Date.now() - 86400000);
		return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
	});
	await dialog.getByLabel('Date', { exact: true }).fill(yesterday);
	await dialog.getByLabel('Start time').fill('18:00');
	await dialog.getByRole('button', { name: 'Save and send' }).click();
	// This workout was sent: said so
	await expect(page.getByRole('status').filter({ hasText: 'Workout sent' })).toBeVisible();

	// Sent with the new time; the same workout (its id), exact length and sets
	await expect(card).toHaveCount(0);
	expect(await outboxOf(page)).toHaveLength(0);
	const saved = await savedWorkouts(userData.userId);
	expect(saved.map((workout) => workout.id)).toEqual([ahead.clientId]);
	const expectedStart = await page.evaluate((day) => new Date(`${day}T18:00`).getTime(), yesterday);
	expect(saved[0].startedAt.getTime()).toBe(expectedStart);
	expect(saved[0].endedAt.getTime() - saved[0].startedAt.getTime()).toBe(length);
	expect(await prisma.workoutExerciseSet.count({ where: { workoutExercise: { workoutId: ahead.clientId } } })).toBe(1);
});

test('Fix date and time with the server out of reach: kept on the phone and said so, never "sent"', async ({
	page,
	userData
}) => {
	const ahead = waitingEntry(userData.userId, {
		state: 'refused',
		attempts: 1,
		lastError: "This workout's start time is more than an hour from now.",
		fixTimes: true
	});
	(ahead.request.workoutData as Record<string, unknown>).startedAt = new Date(Date.now() + 3 * 3600000).toISOString();
	(ahead.request.workoutData as Record<string, unknown>).endedAt = new Date(Date.now() + 4 * 3600000).toISOString();
	await seedOutbox(page, [ahead]);
	await page.goto('/workouts');
	const card = page.getByTestId('outbox-card');
	await page.route(CREATE, (route) => route.abort());
	await card.getByRole('button', { name: 'Fix date and time' }).click();
	const dialog = page.getByRole('dialog');
	const yesterday = await page.evaluate(() => {
		const date = new Date(Date.now() - 86400000);
		return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
	});
	await dialog.getByLabel('Date', { exact: true }).fill(yesterday);
	await dialog.getByLabel('Start time').fill('07:00');
	await dialog.getByRole('button', { name: 'Save and send' }).click();

	// The correction is kept and waits to be sent: the person is told just that
	await expect(page.getByRole('status').filter({ hasText: 'Saved on this phone. Not sent yet.' })).toBeVisible();
	await expect(card.getByTestId('outbox-card-tag')).toHaveText('Not sent yet');
	await expect(page.getByRole('status').filter({ hasText: 'Workout sent' })).toHaveCount(0);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
	const kept = (await outboxOf(page))[0] as { state: string; request: { workoutData: { startedAt: string } } };
	expect(kept.state).toBe('waiting');
	expect(new Date(kept.request.workoutData.startedAt).getTime()).toBeLessThan(Date.now());
});

test('Fix date and time when the workout leaves the list unconfirmed: neither "sent" nor "saved on this phone"', async ({
	page,
	userData
}) => {
	const ahead = waitingEntry(userData.userId, {
		state: 'refused',
		attempts: 1,
		lastError: "This workout's start time is more than an hour from now.",
		fixTimes: true
	});
	(ahead.request.workoutData as Record<string, unknown>).startedAt = new Date(Date.now() + 3 * 3600000).toISOString();
	(ahead.request.workoutData as Record<string, unknown>).endedAt = new Date(Date.now() + 4 * 3600000).toISOString();
	await seedOutbox(page, [ahead]);
	await page.goto('/workouts');
	// While it is being sent, another tab discards it, and the server never answers
	await page.route(CREATE, async (route) => {
		await page.evaluate((key) => localStorage.setItem(key, '[]'), OUTBOX);
		await route.abort();
	});
	await page.getByTestId('outbox-card').getByRole('button', { name: 'Fix date and time' }).click();
	const dialog = page.getByRole('dialog');
	const yesterday = await page.evaluate(() => {
		const date = new Date(Date.now() - 86400000);
		return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
	});
	await dialog.getByLabel('Date', { exact: true }).fill(yesterday);
	await dialog.getByLabel('Start time').fill('07:00');
	await dialog.getByRole('button', { name: 'Save and send' }).click();

	// Gone, and the server never said it had it: the person is told it couldn't be confirmed, not "sent" or "kept"
	await expect(page.getByRole('status').filter({ hasText: "Couldn't confirm this workout was sent" })).toBeVisible();
	await expect(page.getByRole('status').filter({ hasText: 'Workout sent' })).toHaveCount(0);
	await expect(page.getByRole('status').filter({ hasText: 'Saved on this phone' })).toHaveCount(0);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
});

test('Fix date and time from a stale dialog changes nothing: not over a newer correction, not on a workout already gone', async ({
	page,
	userData
}) => {
	const ahead = waitingEntry(userData.userId, {
		state: 'refused',
		attempts: 1,
		lastError: "This workout's start time is more than an hour from now.",
		fixTimes: true
	});
	(ahead.request.workoutData as Record<string, unknown>).startedAt = new Date(Date.now() + 3 * 3600000).toISOString();
	(ahead.request.workoutData as Record<string, unknown>).endedAt = new Date(Date.now() + 4 * 3600000).toISOString();
	await seedOutbox(page, [ahead]);
	await page.goto('/workouts');
	const card = page.getByTestId('outbox-card');
	const dialog = page.getByRole('dialog');
	const fixTo = async (time: string) => {
		await dialog.getByLabel('Start time').fill(time);
		await dialog.getByRole('button', { name: 'Save and send' }).click();
	};
	// What another tab does to the same list while this dialog is open
	const otherTab = (change: 'correct' | 'remove') =>
		page.evaluate(
			({ key, change }) => {
				const entries = JSON.parse(localStorage.getItem(key) ?? '[]');
				if (change === 'remove') localStorage.setItem(key, '[]');
				else {
					entries[0].request.workoutData.startedAt = new Date(Date.now() - 2 * 3600000).toISOString();
					localStorage.setItem(key, JSON.stringify(entries));
				}
			},
			{ key: OUTBOX, change }
		);

	// Corrected in another tab meanwhile: this one doesn't write over it, and says so
	await card.getByRole('button', { name: 'Fix date and time' }).click();
	await otherTab('correct');
	await fixTo('07:00');
	await expect(page.getByRole('status').filter({ hasText: 'changed in another tab' })).toBeVisible();
	const kept = (await outboxOf(page))[0] as { request: { workoutData: { startedAt: string } } };
	expect(new Date(kept.request.workoutData.startedAt).getTime()).toBeLessThan(Date.now());
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);

	// Sent or discarded in another tab meanwhile: nothing is written or sent, and the person is told
	await card.getByRole('button', { name: 'Fix date and time' }).click();
	await otherTab('remove');
	await fixTo('08:00');
	await expect(page.getByRole('status').filter({ hasText: 'no longer waiting' })).toBeVisible();
	await expect(card).toHaveCount(0);
	expect(await outboxOf(page)).toHaveLength(0);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
});

test('Copy details on a phone that won’t copy shows the text to select', async ({ page, userData }) => {
	const refused = waitingEntry(userData.userId, { state: 'refused', attempts: 1, lastError: 'Block not found' });
	await seedOutbox(page, [refused]);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } });
	});
	await page.goto('/workouts');
	await page.getByRole('button', { name: 'Copy details' }).click();
	await expect(page.getByTestId('outbox-card-text')).toHaveValue(/Dumbbell press\n {2}1: 10 x 30 kg, RIR 2/);
});

test('starting the next workout sends the waiting one first; if it can’t be sent, the person is told and starts anyway', async ({
	page,
	userData
}) => {
	const entry = waitingEntry(userData.userId);
	await seedOutbox(page, [entry]);
	// No connection to the server at first: the list keeps it
	let reachable = false;
	await page.route(CREATE, (route) => (reachable ? route.continue() : route.abort('internetdisconnected')));
	await page.goto('/workouts');
	await expect(page.getByTestId('outbox-card')).toHaveCount(1);

	// Starting while it still can't be sent: a warning, and the new workout starts
	await page.getByLabel('create-workout').click();
	await page.getByPlaceholder('Type here').fill('80');
	if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) await pickRoutine(page, 'Blank workout');
	await page.getByRole('button', { name: 'Next' }).click();
	await expect(
		page.getByRole('status').filter({ hasText: "Your last workout hasn't been sent, so today's suggestions" })
	).toBeVisible();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);

	// Reachable: the next start sends it first, with no warning (the blank workout just started is put away)
	reachable = true;
	await page.evaluate(() => localStorage.removeItem('workoutRunes'));
	await page.goto('/workouts');
	// Tap until the start sheet is open: a tap before the page is ready can miss
	await expect(async () => {
		if (!(await page.getByPlaceholder('Type here').isVisible())) await page.getByLabel('create-workout').click();
		await expect(page.getByPlaceholder('Type here')).toBeVisible({ timeout: 1000 });
	}).toPass();
	await page.getByPlaceholder('Type here').fill('80');
	if (await page.getByRole('radio', { name: /^Blank workout/ }).count()) await pickRoutine(page, 'Blank workout');
	await page.getByRole('button', { name: 'Next' }).click();
	await page.waitForURL(/\/workouts\/manage\/exercises/);
	await expect.poll(async () => (await savedWorkouts(userData.userId)).length).toBe(1);
	expect(await outboxOf(page)).toEqual([]);
});

test('signing out with a workout waiting asks first; with none it signs out at once', async ({ page, userData }) => {
	await seedOutbox(page, [
		waitingEntry(userData.userId, { state: 'refused', attempts: 1, lastError: 'Block not found' })
	]);
	await page.goto('/workouts');
	await expect(page.getByTestId('outbox-card')).toHaveCount(1);
	await page.locator('[data-melt-dropdown-menu-trigger]:visible').last().click();
	await page.getByRole('menuitem', { name: 'Logout' }).click();
	await expect(page.getByRole('dialog')).toContainText("1 workout hasn't been sent yet");
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	// Still signed in, still waiting
	expect(await outboxOf(page)).toHaveLength(1);
	await expect(page).toHaveURL(/\/workouts/);
});

/** A valid save as it goes over HTTP */
function createBody(clientId: string) {
	return {
		json: {
			clientId,
			workoutData: { userBodyweight: 80, routineName: null, startedAt: new Date(Date.now() - 3600000).toISOString() },
			workoutExercises: [
				{
					name: 'Dumbbell press',
					targetMuscleGroup: 'Chest',
					setType: 'Straight',
					repRangeStart: 8,
					repRangeEnd: 12,
					exerciseIndex: 0
				}
			],
			workoutExercisesSets: [[{ setIndex: 0, reps: 10, load: 30, RIR: 2, skipped: false }]],
			workoutExercisesMiniSets: [[[]]]
		}
	};
}

test('a signed-out save over HTTP answers 401 UNAUTHORIZED, not a server error', async ({ baseURL, userData }) => {
	// A context with no sign-in at all (a plain one would take on the signed-in test user's cookies)
	const none = { cookies: [], origins: [] };
	const signedOut = await playwrightRequest.newContext({ baseURL, storageState: none });
	const clientId = createId();
	const response = await signedOut.post('/trpc/workouts.create', { data: createBody(clientId) });
	expect(response.status()).toBe(401);
	const body = await response.json();
	expect(body.error.json.data).toMatchObject({ code: 'UNAUTHORIZED', httpStatus: 401 });
	// A bogus session is the same as none
	const bogus = await playwrightRequest.newContext({
		baseURL,
		storageState: none,
		extraHTTPHeaders: { cookie: 'authjs.session-token=expired' }
	});
	expect((await bogus.post('/trpc/workouts.create', { data: createBody(clientId) })).status()).toBe(401);
	expect(await savedWorkouts(userData.userId)).toHaveLength(0);
	await signedOut.dispose();
	await bogus.dispose();
	// A page opened signed out still goes to sign-in, as before
	const visitor = await playwrightRequest.newContext({ baseURL, storageState: none });
	const home = await visitor.get('/workouts', { maxRedirects: 0 });
	expect(home.status()).toBe(303);
	await visitor.dispose();
});

test('a signed-in save over HTTP is unchanged: it answers with the workout', async ({ page, userData }) => {
	const clientId = createId();
	const answer = await page.request.post('/trpc/workouts.create', { data: createBody(clientId) });
	expect(answer.status()).toBe(200);
	expect((await savedWorkouts(userData.userId)).map((workout) => workout.id)).toEqual([clientId]);
});

test('reloading the "Saved on this phone" page keeps saying so; with nothing waiting it says so and leads back to the list', async ({
	page,
	context,
	userData
}) => {
	await finishPageWithOneSet(page);
	await context.setOffline(true);
	await press(page).click();
	await expect(page.getByTestId('saved-on-phone')).toBeVisible();
	// The server is reachable again but the save is still refused (aborted): the workout keeps waiting
	await page.route(CREATE, (route) => route.abort());
	await context.setOffline(false);
	// Reloaded with the workout waiting: a message, no blank page
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.reload();
	await expect(page.getByTestId('saved-on-phone')).toContainText('kept on this phone');
	expect(errors).toEqual([]);
	// Once it is sent (by Send now, or by a try the app makes by itself) nothing waits: the page says there is no
	// workout here, with a way back to the list
	await page.unroute(CREATE);
	await expect(async () => {
		const sendNow = page.getByTestId('saved-on-phone').getByRole('button', { name: 'Send now' });
		if (await sendNow.isEnabled({ timeout: 500 }).catch(() => false)) await sendNow.click({ timeout: 1000 });
		await expect(page.getByTestId('no-workout-here')).toBeVisible({ timeout: 2000 });
	}).toPass({ timeout: 30000 });
	expect(await savedWorkouts(userData.userId)).toHaveLength(1);
	expect(errors).toEqual([]);
	await page.reload();
	await page.getByTestId('no-workout-here').getByRole('button', { name: 'Back to workouts' }).click();
	await page.waitForURL('/workouts');
});

test('a workout sent while the Workouts list is open shows in the list and the calendar at once, no reload', async ({
	page,
	userData
}) => {
	// One saved workout already: the list has loaded and finished ("That's all") before the other one is sent
	await prisma.workout.create({
		data: {
			userId: userData.userId,
			userBodyweight: 80,
			startedAt: new Date(Date.now() - 30 * 3600000),
			endedAt: new Date(Date.now() - 29 * 3600000),
			routineName: 'Old one'
		}
	});
	const entry = waitingEntry(userData.userId);
	entry.label = 'Just sent';
	const data = entry.request.workoutData as Record<string, unknown>;
	data.routineName = 'Just sent';
	// Done a few minutes ago, and today (just after midnight, "10 minutes ago" is yesterday): today's cell on the calendar
	const midnight = new Date();
	midnight.setHours(0, 0, 0, 0);
	const started = Math.max(Date.now() - 10 * 60000, midnight.getTime());
	data.startedAt = new Date(started).toISOString();
	data.endedAt = new Date(Math.min(started + 5 * 60000, Date.now())).toISOString();
	await seedOutbox(page, [entry]);
	// The send fails until the connection is "back", so the workout waits while the list loads
	await page.route(CREATE, (route) => route.abort());
	await page.goto('/workouts');
	await expect(page.getByTestId('outbox-card')).toHaveCount(1);
	await expect(page.getByTestId('workout-name')).toHaveText(['Old one']);
	const today = page.locator('[data-today="true"]');
	await expect(today).toHaveAttribute('data-done', 'false');

	await page.unroute(CREATE);
	await page.getByTestId('outbox-card').getByRole('button', { name: 'Send now' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Workout sent' })).toBeVisible({ timeout: 15000 });
	// In the list (newest first) without leaving the page
	await expect(page.getByTestId('workout-name')).toHaveText(['Just sent', 'Old one']);
	await expect(page.getByTestId('outbox-card')).toHaveCount(0);
	await expect(today).toHaveAttribute('data-done', 'true');
	await expect(today).toContainText('Just sent');
});
