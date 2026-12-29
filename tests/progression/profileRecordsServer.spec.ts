import { test, expect } from '@playwright/test';
import { createId } from '@paralleldrive/cuid2';
import { config } from 'dotenv';
config();
import { prisma } from '../../src/lib/prisma';
import { createCaller } from '../../src/lib/trpc/router';
import {
	dayKeyInTimeZone,
	formatPersonalRecordItem,
	latestMilestone,
	milestoneWalk,
	nextMilestone,
	repsMilestoneThresholdsCrossed,
	volumeMilestoneThresholdsCrossed,
	workoutMilestoneThresholdsCrossed
} from '../../src/lib/utils/personalRecords';
import type { MuscleGroup } from '../../src/lib/utils/prismaEnums';
import { deleteTestUsers } from '../deleteTestUsers';

// The Profile's records: each exercise's current best of every record type, the lifetime totals and the
// milestone shelf, from stats.profileRecords. Days are UTC days (timeZone UTC) unless a test says otherwise

const createdUserIds: string[] = [];
test.afterAll(async () => {
	await deleteTestUsers(prisma, { id: { in: createdUserIds } });
});

async function makeUser(homeWeightUnit: 'KG' | 'LB' = 'KG') {
	const userId = createId();
	createdUserIds.push(userId);
	await prisma.user.create({
		data: { id: userId, email: `profile-records-${userId}@myfit.com`, settings: { create: { homeWeightUnit } } }
	});
	return { userId, caller: createCaller({ event: {} as never, userId }) };
}

/** Noon UTC, this many days ago: relative to the real clock, so nothing here expires */
function daysAgo(days: number, hour = 12) {
	const date = new Date();
	date.setUTCDate(date.getUTCDate() - days);
	date.setUTCHours(hour, 0, 0, 0);
	return date;
}
const utcDay = (date: Date) => date.toISOString().slice(0, 10);

type Seed = { reps?: number; load?: number; timeSeconds?: number; distanceMeters?: number; skipped?: boolean };

type Entry = (
	| { exercise: { id: string; name: string; targetMuscleGroup: MuscleGroup } }
	| { unlinked: { name: string; targetMuscleGroup: MuscleGroup } }
) & { sets: Seed[] };

/** One workout of the given exercises (a linked exercise, or a saved name and group for an unlinked one) */
async function logWorkout(userId: string, at: Date, entries: Entry[]) {
	const workout = await prisma.workout.create({
		data: {
			userId,
			userBodyweight: 80,
			startedAt: at,
			endedAt: new Date(at.getTime() + 1800000),
			workoutExercises: {
				create: entries.map((entry, exerciseIndex) => {
					const linked = 'exercise' in entry ? entry.exercise : null;
					const saved = 'exercise' in entry ? entry.exercise : entry.unlinked;
					const cardio = entry.sets.some((set) => set.timeSeconds !== undefined);
					return {
						exerciseIndex,
						exerciseId: linked?.id ?? null,
						name: saved.name,
						targetMuscleGroup: saved.targetMuscleGroup,
						setType: cardio ? ('V2' as const) : ('Straight' as const),
						repRangeStart: cardio ? 1 : 5,
						repRangeEnd: cardio ? 1 : 10,
						sets: {
							create: entry.sets.map((set, setIndex) => ({
								setIndex,
								reps: set.reps ?? 0,
								load: set.load ?? 0,
								RIR: 0,
								skipped: set.skipped ?? false,
								timeSeconds: set.timeSeconds,
								distanceMeters: set.distanceMeters
							}))
						}
					};
				})
			}
		}
	});
	return workout.id;
}

const lift = (load: number) => [{ reps: 5, load }];

test('the newest win is the medal; a first log, a gain too small to show and other users earn none', async () => {
	const { userId, caller } = await makeUser();
	const other = await makeUser();
	const [bench, squat, row] = await Promise.all(
		['Bench press', 'Back squat', 'Barbell row'].map((name) =>
			prisma.exercise.create({ data: { userId, name, targetMuscleGroup: 'Chest' } })
		)
	);
	// Bench: a baseline and then two wins. Squat: logged once. Row: a gain of 0.0001 kg, which shows as the same weight
	await logWorkout(userId, daysAgo(20), [{ exercise: bench, sets: lift(100) }]);
	await logWorkout(userId, daysAgo(10), [{ exercise: bench, sets: lift(105) }]);
	await logWorkout(userId, daysAgo(3), [{ exercise: bench, sets: lift(110) }]);
	await logWorkout(userId, daysAgo(15), [{ exercise: squat, sets: lift(140) }]);
	await logWorkout(userId, daysAgo(14), [{ exercise: row, sets: lift(80) }]);
	await logWorkout(userId, daysAgo(7), [{ exercise: row, sets: lift(80.0001) }]);
	// Someone else's records never show up
	const theirs = await prisma.exercise.create({
		data: { userId: other.userId, name: 'Their press', targetMuscleGroup: 'Chest' }
	});
	await logWorkout(other.userId, daysAgo(9), [{ exercise: theirs, sets: lift(50) }]);
	await logWorkout(other.userId, daysAgo(2), [{ exercise: theirs, sets: lift(60) }]);

	const records = await caller.stats.profileRecords({ timeZone: 'UTC' });

	const exercises = records.groups.flatMap((group) => group.exercises);
	expect(exercises.map((exercise) => exercise.name)).toEqual(['Bench press']);
	const medals = exercises[0].medals;
	// Strength: the four kinds, each from the newest win (110 kg, three days ago), not from the first one
	expect(medals.map((medal) => medal.type)).toEqual(['1rm', 'weight', 'setVolume', 'sessionVolume']);
	expect(new Set(medals.map((medal) => medal.dayKey))).toEqual(new Set([utcDay(daysAgo(3))]));
	const weight = medals.find((medal) => medal.type === 'weight')!;
	expect(weight.item.type === 'weight' && weight.item.valueKg).toBe(110);
	expect(records.trophy).toEqual({ medalCount: 4, exerciseCount: 1, latestDayKey: utcDay(daysAgo(3)) });
});

test('exercises are grouped by muscle group, a custom group by its own name and distance or time under Cardio', async () => {
	const { userId, caller } = await makeUser();
	const [incline, bridge, run, plank, archived] = await Promise.all([
		prisma.exercise.create({ data: { userId, name: 'Incline press', targetMuscleGroup: 'Chest' } }),
		prisma.exercise.create({
			data: { userId, name: 'Neck bridge', targetMuscleGroup: 'Custom', customMuscleGroup: 'Neck work' }
		}),
		prisma.exercise.create({
			data: { userId, name: 'Road run', targetMuscleGroup: 'Cardio', measure: 'DistanceTime', distanceUnit: 'KM' }
		}),
		prisma.exercise.create({ data: { userId, name: 'Plank hold', targetMuscleGroup: 'Abs', measure: 'Time' } }),
		prisma.exercise.create({ data: { userId, name: 'Old dip', targetMuscleGroup: 'Triceps', archived: true } })
	]);
	const baseline = daysAgo(12);
	const win = daysAgo(4);
	await logWorkout(userId, baseline, [
		{ exercise: incline, sets: lift(60) },
		{ exercise: bridge, sets: lift(20) },
		{ exercise: run, sets: [{ distanceMeters: 5000, timeSeconds: 1500 }] },
		{ exercise: plank, sets: [{ timeSeconds: 60 }] },
		{ exercise: archived, sets: lift(30) },
		{ unlinked: { name: 'Legacy curl', targetMuscleGroup: 'Biceps' }, sets: lift(15) },
		{ unlinked: { name: 'Legacy hold', targetMuscleGroup: 'Abs' }, sets: [{ timeSeconds: 30 }] }
	]);
	await logWorkout(userId, win, [
		{ exercise: incline, sets: lift(65) },
		{ exercise: bridge, sets: lift(25) },
		{ exercise: run, sets: [{ distanceMeters: 6000, timeSeconds: 1700 }] },
		{ exercise: plank, sets: [{ timeSeconds: 90 }] },
		{ exercise: archived, sets: lift(35) },
		{ unlinked: { name: 'Legacy curl', targetMuscleGroup: 'Biceps' }, sets: lift(17.5) },
		{ unlinked: { name: 'Legacy hold', targetMuscleGroup: 'Abs' }, sets: [{ timeSeconds: 45 }] }
	]);
	// The hold is skipped in the latest workout: a skipped row says nothing of how it is measured, so it stays Cardio
	await logWorkout(userId, daysAgo(1), [
		{ unlinked: { name: 'Legacy hold', targetMuscleGroup: 'Abs' }, sets: [{ timeSeconds: 45, skipped: true }] }
	]);

	const records = await caller.stats.profileRecords({ timeZone: 'UTC' });

	// All of them improved on the same day, so the groups follow each other A to Z
	expect(records.groups.map((group) => [group.label, group.exercises.map((exercise) => exercise.name)])).toEqual([
		['Biceps', ['Legacy curl']],
		['Cardio', ['Legacy hold', 'Plank hold', 'Road run']],
		['Chest', ['Incline press']],
		['Neck work', ['Neck bridge']],
		['Triceps', ['Old dip']]
	]);
	const byName = Object.fromEntries(records.groups.flatMap((g) => g.exercises).map((e) => [e.name, e]));
	// An archived exercise keeps its medals; an unlinked one has no exercise to open
	expect(byName['Old dip'].archived).toBe(true);
	expect(byName['Incline press'].archived).toBe(false);
	expect(byName['Legacy curl'].exerciseId).toBeNull();
	expect(byName['Incline press'].exerciseId).toBe(incline.id);
	// A distance and time run earns the distance (never the duration), a timed exercise the duration
	expect(byName['Road run'].medals.map((medal) => medal.type)).toEqual(['distance']);
	expect(byName['Plank hold'].medals.map((medal) => medal.type)).toEqual(['duration']);
	expect(records.trophy.exerciseCount).toBe(7);
});

test('the milestone shelf follows the lifetime totals and the ladders the dashboard uses', async () => {
	// The ladders agree with the dashboard's crossing functions: the highest one at or below a total is what
	// moving from nothing to that total crosses, and the next one is the first above it
	const cases = [
		{
			counter: 'workouts',
			crossed: workoutMilestoneThresholdsCrossed,
			totals: [0, 9, 10, 99, 100, 149, 150, 500, 599, 600, 601, 1250]
		},
		{
			counter: 'volume',
			crossed: volumeMilestoneThresholdsCrossed,
			totals: [0, 9999, 10000, 999999, 1000000, 1499999, 1500000, 2000001]
		},
		{
			counter: 'reps',
			crossed: repsMilestoneThresholdsCrossed,
			totals: [0, 999, 1000, 2499, 2500, 100000, 149999, 150000, 200001]
		}
	] as const;
	for (const { counter, crossed, totals } of cases) {
		for (const total of totals) {
			const latest = latestMilestone(counter, total);
			expect(latest, `${counter} ${total}`).toBe(crossed(0, total));
			const next = nextMilestone(counter, total);
			expect(next, `${counter} next after ${total}`).not.toBeNull();
			expect(next!, `${counter} next after ${total}`).toBeGreaterThan(total);
			expect(latestMilestone(counter, next!), `${counter} ${total}`).toBe(next);
		}
	}

	// The shelf: 9 workouts have earned nothing yet, the 10th earns the first medal
	const nine = await makeUser();
	const ten = await makeUser();
	const squat = await prisma.exercise.create({
		data: { userId: ten.userId, name: 'Squat', targetMuscleGroup: 'Chest' }
	});
	let tenth = '';
	for (let i = 0; i < 10; i++) {
		if (i < 9) await logWorkout(nine.userId, daysAgo(30 - i), []);
		// The 10th also lifts 1000 reps at 10 kg: 10,000 kg of volume and 1,000 reps, so all three counters cross in it
		tenth = await logWorkout(
			ten.userId,
			daysAgo(30 - i),
			i === 9 ? [{ exercise: squat, sets: [{ reps: 1000, load: 10 }] }] : []
		);
	}
	const before = await nine.caller.stats.profileRecords({ timeZone: 'UTC' });
	expect(before.shelf.workouts).toEqual({ total: 9, earned: [], next: 10 });
	// Each earned medal says which workout crossed it, so the Profile can open that workout
	const after = await ten.caller.stats.profileRecords({ timeZone: 'UTC' });
	expect(after.shelf.workouts).toEqual({ total: 10, earned: [{ threshold: 10, workoutId: tenth }], next: 25 });
	expect(after.shelf.volume).toEqual({ total: 10000, earned: [{ threshold: 10000, workoutId: tenth }], next: 25000 });
	expect(after.shelf.reps).toEqual({ total: 1000, earned: [{ threshold: 1000, workoutId: tenth }], next: 2500 });
});

test('a win near midnight is on the phone’s day, not the UTC day', async () => {
	const { userId, caller } = await makeUser();
	const press = await prisma.exercise.create({ data: { userId, name: 'Overhead press', targetMuscleGroup: 'Chest' } });
	await logWorkout(userId, daysAgo(9), [{ exercise: press, sets: lift(40) }]);
	// 20:00 UTC is 04:00 the next day in Hong Kong (UTC+8)
	const win = daysAgo(5, 20);
	await logWorkout(userId, win, [{ exercise: press, sets: lift(45) }]);

	const nextDay = new Date(win);
	nextDay.setUTCDate(nextDay.getUTCDate() + 1);
	const hongKong = await caller.stats.profileRecords({ timeZone: 'Asia/Hong_Kong' });
	expect(hongKong.trophy.latestDayKey).toBe(utcDay(nextDay));
	const utc = await caller.stats.profileRecords({ timeZone: 'UTC' });
	expect(utc.trophy.latestDayKey).toBe(utcDay(win));
});

test('days follow the time zone through daylight saving, and a bad zone falls back to UTC', () => {
	// 07:30 UTC on a summer day is 00:30 in Los Angeles (PDT), on a winter day 23:30 the evening before (PST):
	// one fixed offset for both would date one of them wrong
	const losAngeles = dayKeyInTimeZone('America/Los_Angeles');
	expect(losAngeles(new Date(Date.UTC(2020, 6, 1, 7, 30)))).toBe('2020-07-01');
	expect(losAngeles(new Date(Date.UTC(2020, 0, 1, 7, 30)))).toBe('2019-12-31');
	expect(dayKeyInTimeZone('Not/AZone')(new Date(Date.UTC(2020, 0, 1, 7, 30)))).toBe('2020-01-01');
});

test('one workout can reach several milestones, each named after it, and pounds round as the dashboard does', async () => {
	const set = (reps: number, load: number) => ({ reps, load, RIR: 0, skipped: false, miniSets: [] });
	const workout = (id: string, day: number, reps: number, load: number) => ({
		id,
		startedAt: new Date(Date.UTC(2020, 0, day)),
		userBodyweight: 80,
		workoutExercises: [{ name: 'Squat', weightUnit: 'KG' as const, bodyweightFraction: null, sets: [set(reps, load)] }]
	});
	// Given newest first: the walk sorts them. The big workout passes 10k and 25k kg, and 1k and 2.5k reps, at once
	const { totals, latestEarned } = milestoneWalk([workout('big', 2, 3000, 10), workout('small', 1, 1, 1)], 'KG');
	expect(totals).toEqual({ workouts: 2, volumeKg: 30001, reps: 3001 });
	expect(latestEarned.volume).toEqual({ threshold: 25000, workoutId: 'big' });
	expect(latestEarned.reps).toEqual({ threshold: 2500, workoutId: 'big' });
	expect(latestEarned.workouts).toBeNull();

	// 4535.9237 kg is 10,000 lb: summed in kg and shown in pounds it still reaches the 10,000 lb milestone
	const { userId, caller } = await makeUser('LB');
	const press = await prisma.exercise.create({ data: { userId, name: 'Deadlift', targetMuscleGroup: 'Chest' } });
	const heavy = await logWorkout(userId, daysAgo(3), [{ exercise: press, sets: [{ reps: 1, load: 4535.9237 }] }]);
	const records = await caller.stats.profileRecords({ timeZone: 'UTC' });
	expect(records.shelf.volume).toEqual({ total: 10000, earned: [{ threshold: 10000, workoutId: heavy }], next: 25000 });
});

test('a future-dated workout counts toward no medal, total or milestone', async () => {
	const { userId, caller } = await makeUser();
	const press = await prisma.exercise.create({ data: { userId, name: 'Strict press', targetMuscleGroup: 'Chest' } });
	await logWorkout(userId, daysAgo(10), [{ exercise: press, sets: lift(40) }]);
	await logWorkout(userId, daysAgo(5), [{ exercise: press, sets: lift(45) }]);
	// A phone clock set ahead: a bigger lift and a 10th workout in the future, that the server's clock has not reached
	for (let i = 0; i < 7; i++) await logWorkout(userId, daysAgo(20 + i), []);
	await logWorkout(userId, daysAgo(-3), [{ exercise: press, sets: lift(100) }]);

	const records = await caller.stats.profileRecords({ timeZone: 'UTC' });
	const weight = records.groups.flatMap((g) => g.exercises)[0].medals.find((medal) => medal.type === 'weight');
	expect(weight?.item).toMatchObject({ valueKg: 45 });
	expect(records.trophy.latestDayKey).toBe(utcDay(daysAgo(5)));
	// Nine workouts so far: the future one would have been the 10th
	expect(records.shelf.workouts).toEqual({ total: 9, earned: [], next: 10 });
});

test('extreme stored loads and inside-cap huge reps stay O(1) on Profile with no Infinity labels', async () => {
	const { userId, caller } = await makeUser('LB');
	const squat = await prisma.exercise.create({ data: { userId, name: 'Extreme squat', targetMuscleGroup: 'Chest' } });
	// Earlier normal workout so subsequent workouts would otherwise try to award PRs
	await logWorkout(userId, daysAgo(5), [{ exercise: squat, sets: [{ reps: 5, load: 100 }] }]);
	// Inside-cap loads with INT4_MAX reps (previously allocated ~429k–43M milestone Map entries)
	await logWorkout(userId, daysAgo(4), [{ exercise: squat, sets: [{ reps: 2_147_483_647, load: 100 }] }]);
	await logWorkout(userId, daysAgo(3), [{ exercise: squat, sets: [{ reps: 2_147_483_647, load: 10_000 }] }]);
	// Already-stored legacy load far above the new cap that overflows roundWeight(fromKg(x, 'LB'))
	await logWorkout(userId, daysAgo(2), [{ exercise: squat, sets: [{ reps: 5, load: 1e307 }] }]);

	const records = await caller.stats.profileRecords({ timeZone: 'UTC' });
	expect(records.totals.workouts).toBe(4);
	expect(Number.isFinite(records.shelf.volume.total)).toBe(true);
	expect(Number.isFinite(records.shelf.reps.total)).toBe(true);
	expect(records.shelf.volume.earned.length).toBeLessThanOrEqual(1);
	expect(records.shelf.reps.earned.length).toBeLessThanOrEqual(1);

	for (const group of records.groups) {
		for (const ex of group.exercises) {
			for (const medal of ex.medals) {
				const fmt = formatPersonalRecordItem(medal.item, 'LB', ex.distanceUnit, true);
				expect(fmt.valueText).not.toContain('Infinity');
				expect(fmt.valueText).not.toContain('∞');
				expect(fmt.prevText).not.toContain('Infinity');
				expect(fmt.prevText).not.toContain('∞');
			}
		}
	}

	// Beyond safe-integer total: latestMilestone stays bounded and nextMilestone returns null (never stalls)
	expect(latestMilestone('volume', Number.MAX_SAFE_INTEGER + 10_000_000)).not.toBeNull();
	expect(nextMilestone('volume', Number.MAX_SAFE_INTEGER)).toBeNull();
	expect(nextMilestone('volume', Number.POSITIVE_INFINITY)).toBeNull();
	expect(latestMilestone('volume', Number.POSITIVE_INFINITY)).toBeNull();
});
