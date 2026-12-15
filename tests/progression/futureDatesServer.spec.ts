import { test, expect } from '@playwright/test';
import { createId } from '@paralleldrive/cuid2';
import { config } from 'dotenv';
config();
import { prisma } from '../../src/lib/prisma';
import { createCaller } from '../../src/lib/trpc/router';
import { classifyFailure } from '../../src/lib/utils/outbox';
import { deleteTestUsers } from '../deleteTestUsers';
import { pullRows as rows } from '../support/blocks';

/**
 * A workout can't start (or, edited, end) more than an hour after the server's clock: a phone clock a little
 * fast still saves, a wrong date or a phone set hours ahead is refused, saying which time to fix, with a
 * refusal of its own that a workout waiting on the phone can be fixed from
 */

const createdUserIds: string[] = [];
test.afterAll(async () => {
	await deleteTestUsers(prisma, { id: { in: createdUserIds } });
});

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

async function newPerson() {
	const userId = createId();
	createdUserIds.push(userId);
	await prisma.user.create({ data: { id: userId, email: `future-${userId}@myfit.com` } });
	await prisma.exercise.create({ data: { userId, name: rows.name, targetMuscleGroup: rows.targetMuscleGroup } });
	return { userId, caller: createCaller({ event: {} as never, userId }) };
}

/** A workout of one set of rows */
function request(startedAt: Date, extra: Record<string, unknown> = {}, workoutData: Record<string, unknown> = {}) {
	return {
		workoutData: { userBodyweight: 80, routineName: 'Pull A', startedAt, ...workoutData },
		workoutExercises: [{ ...rows, exerciseIndex: 0 }],
		workoutExercisesSets: [[{ setIndex: 0, reps: 12, load: 42.5, RIR: 2, skipped: false }]],
		workoutExercisesMiniSets: [[[]]],
		...extra
	};
}

test('a start up to an hour ahead is saved; further ahead is refused, naming the start, after the duplicate check', async () => {
	const { userId, caller } = await newPerson();
	// A phone clock a little fast: saved at the start it gives, and, the server's clock being earlier, ending there
	// too (never before it), whether its last set was later or it has none
	const ahead = new Date(Date.now() + 59 * MINUTE);
	const withEnd = createId();
	await caller.workouts.create(
		request(ahead, { clientId: withEnd }, { endedAt: new Date(ahead.getTime() + 45 * MINUTE) })
	);
	const noEnd = createId();
	await caller.workouts.create(request(ahead, { clientId: noEnd }));
	for (const id of [withEnd, noEnd]) {
		const saved = await prisma.workout.findUniqueOrThrow({ where: { id } });
		expect(saved.startedAt).toEqual(ahead);
		expect(saved.endedAt).toEqual(ahead);
	}
	expect(await prisma.workout.count({ where: { userId } })).toBe(2);

	// More than an hour ahead: refused, with its own code, and nothing saved
	const refused = caller.workouts.create(request(new Date(Date.now() + 61 * MINUTE), { clientId: createId() }));
	await expect(refused).rejects.toMatchObject({
		code: 'UNPROCESSABLE_CONTENT',
		message: expect.stringContaining('start time'),
		cause: { which: 'start' }
	});
	expect(await prisma.workout.count({ where: { userId } })).toBe(2);

	// A workout already saved and sent again (its answer was lost) is still "already saved", whatever its time says
	const clientId = createId();
	await caller.workouts.create(request(new Date(Date.now() - HOUR), { clientId }));
	const again = await caller.workouts.create(request(new Date(Date.now() + 5 * HOUR), { clientId }));
	expect(again).toMatchObject({ workoutId: clientId, alreadySaved: true });

	// The phone's outbox reads this refusal (its own marker) as a time to fix; another 422, or an app too old for the
	// server, is a plain refusal with its own words
	const asSent = {
		shape: { message: 'x', data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422, futureTime: 'start' } }
	};
	expect(classifyFailure(asSent)).toEqual({ kind: 'refused', reason: 'x', fixTimes: true });
	const otherUnprocessable = {
		shape: { message: 'y', data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422, futureTime: null } }
	};
	expect(classifyFailure(otherUnprocessable)).toEqual({ kind: 'refused', reason: 'y' });
	const tooOld = { shape: { message: 'x', data: { code: 'BAD_REQUEST', httpStatus: 400 } } };
	expect(classifyFailure(tooOld).fixTimes).toBeUndefined();
});

test('an edit is refused when its start or its end is more than an hour ahead, naming which', async () => {
	const { caller } = await newPerson();
	const startedAt = new Date(Date.now() - 3 * HOUR);
	const { workoutId } = await caller.workouts.create(request(startedAt));
	const edit = (start: Date, end: Date) =>
		caller.workouts.editById({ id: workoutId, data: request(start), endedAt: end });

	await expect(edit(new Date(Date.now() + 2 * HOUR), new Date(Date.now() + 3 * HOUR))).rejects.toMatchObject({
		code: 'UNPROCESSABLE_CONTENT',
		message: expect.stringContaining('start time')
	});
	// A start in the past and a length that runs it on past the hour
	await expect(edit(new Date(Date.now() - HOUR), new Date(Date.now() + 2 * HOUR))).rejects.toMatchObject({
		code: 'UNPROCESSABLE_CONTENT',
		message: expect.stringContaining('end time')
	});
	expect((await prisma.workout.findUniqueOrThrow({ where: { id: workoutId } })).startedAt).toEqual(startedAt);

	// Fixed: saved
	const fixedStart = new Date(Date.now() - 2 * HOUR);
	await edit(fixedStart, new Date(fixedStart.getTime() + HOUR));
	expect((await prisma.workout.findUniqueOrThrow({ where: { id: workoutId } })).startedAt).toEqual(fixedStart);
});
