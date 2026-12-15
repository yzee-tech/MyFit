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
function request(startedAt: Date, extra: Record<string, unknown> = {}) {
	return {
		workoutData: { userBodyweight: 80, routineName: 'Pull A', startedAt },
		workoutExercises: [{ ...rows, exerciseIndex: 0 }],
		workoutExercisesSets: [[{ setIndex: 0, reps: 12, load: 42.5, RIR: 2, skipped: false }]],
		workoutExercisesMiniSets: [[[]]],
		...extra
	};
}

test('a start up to an hour ahead is saved; further ahead is refused, naming the start, after the duplicate check', async () => {
	const { userId, caller } = await newPerson();
	// A phone clock a little fast: saved
	await caller.workouts.create(request(new Date(Date.now() + 59 * MINUTE)));
	expect(await prisma.workout.count({ where: { userId } })).toBe(1);

	// More than an hour ahead: refused, with its own code, and nothing saved
	const refused = caller.workouts.create(request(new Date(Date.now() + 61 * MINUTE), { clientId: createId() }));
	await expect(refused).rejects.toMatchObject({
		code: 'UNPROCESSABLE_CONTENT',
		message: expect.stringContaining('start time')
	});
	expect(await prisma.workout.count({ where: { userId } })).toBe(1);

	// A workout already saved and sent again (its answer was lost) is still "already saved", whatever its time says
	const clientId = createId();
	await caller.workouts.create(request(new Date(Date.now() - HOUR), { clientId }));
	const again = await caller.workouts.create(request(new Date(Date.now() + 5 * HOUR), { clientId }));
	expect(again).toMatchObject({ workoutId: clientId, alreadySaved: true });

	// The phone's outbox reads the refusal as a date to fix, not as an app too old for the server
	const asSent = { shape: { message: 'x', data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422 } } };
	expect(classifyFailure(asSent)).toEqual({ kind: 'refused', reason: 'x', fixTimes: true });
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
