import { test, expect } from '@playwright/test';
import { createId } from '@paralleldrive/cuid2';
import { config } from 'dotenv';
config();
import { prisma } from '../../src/lib/prisma';
import { createCaller } from '../../src/lib/trpc/router';
import {
	computePersonalRecords,
	evaluateLiveExerciseRecords,
	personalRecordsDays,
	personalRecordsWindow
} from '../../src/lib/utils/personalRecords';
import type { MuscleGroup } from '../../src/lib/utils/prismaEnums';
import { deleteTestUsers } from '../deleteTestUsers';

const createdUserIds: string[] = [];
test.afterAll(async () => {
	await deleteTestUsers(prisma, { id: { in: createdUserIds } });
});

async function makeUser(homeWeightUnit: 'KG' | 'LB' = 'KG') {
	const userId = createId();
	createdUserIds.push(userId);
	await prisma.user.create({
		data: {
			id: userId,
			email: `record-bests-${userId}@myfit.com`,
			settings: { create: { homeWeightUnit } }
		}
	});
	const caller = createCaller({ event: {} as never, userId });
	return { userId, caller };
}

function daysAgo(days: number, hour = 10, minute = 0) {
	const d = new Date();
	d.setUTCDate(d.getUTCDate() - days);
	d.setUTCHours(hour, minute, 0, 0);
	return d;
}

async function logWorkout(
	userId: string,
	startedAt: Date,
	entries: Array<{
		exerciseId: string | null;
		name: string;
		targetMuscleGroup?: MuscleGroup;
		weightUnit?: 'KG' | 'LB' | 'LEVEL';
		bodyweightFraction?: number | null;
		weightSetId?: string | null;
		sets: Array<{
			reps?: number;
			load?: number;
			RIR?: number;
			skipped?: boolean;
			timeSeconds?: number | null;
			distanceMeters?: number | null;
		}>;
	}>,
	userBodyweight = 80
) {
	return prisma.workout.create({
		data: {
			userId,
			userBodyweight,
			startedAt,
			endedAt: new Date(startedAt.getTime() + 1800_000),
			workoutExercises: {
				create: entries.map((entry, exerciseIndex) => ({
					exerciseIndex,
					exerciseId: entry.exerciseId,
					name: entry.name,
					targetMuscleGroup: entry.targetMuscleGroup ?? 'Chest',
					weightUnit: entry.weightUnit ?? 'KG',
					bodyweightFraction: entry.bodyweightFraction ?? null,
					weightSetId: entry.weightSetId ?? null,
					setType: 'Straight',
					repRangeStart: 5,
					repRangeEnd: 10,
					sets: {
						create: entry.sets.map((s, setIndex) => ({
							setIndex,
							reps: s.reps ?? 5,
							load: s.load ?? 0,
							RIR: s.RIR ?? 1,
							skipped: s.skipped ?? false,
							timeSeconds: s.timeSeconds ?? null,
							distanceMeters: s.distanceMeters ?? null
						}))
					}
				}))
			}
		}
	});
}

test('workouts.recordBests matches stats.profileRecords and stats.personalRecords across first-day and same-day history', async () => {
	const { userId, caller } = await makeUser('KG');
	const bench = await prisma.exercise.create({
		data: { userId, name: 'Barbell bench', targetMuscleGroup: 'Chest' }
	});
	const squat = await prisma.exercise.create({
		data: { userId, name: 'High-bar squat', targetMuscleGroup: 'Quads' }
	});

	// Yesterday squat = 100 kg; earlier today squat = 110 kg
	await logWorkout(userId, daysAgo(1, 10), [
		{ exerciseId: squat.id, name: 'Old squat name', sets: [{ load: 100, reps: 5, RIR: 1 }] }
	]);
	await logWorkout(userId, daysAgo(0, 0, 10), [
		{ exerciseId: squat.id, name: squat.name, sets: [{ load: 110, reps: 5, RIR: 1 }] }
	]);

	// Very first day for bench: W1 = 80 kg, W2 = 85 kg (both earlier today in UTC)
	const w1At = daysAgo(0, 0, 5);
	const w2At = daysAgo(0, 0, 15);
	const now = new Date();
	// Ensure both are strictly in the past relative to server clock even right after UTC midnight
	const bench1 = w1At.getTime() >= now.getTime() ? new Date(now.getTime() - 20_000) : w1At;
	const bench2 = w2At.getTime() >= now.getTime() ? new Date(now.getTime() - 10_000) : w2At;
	await logWorkout(userId, bench1, [{ exerciseId: bench.id, name: bench.name, sets: [{ load: 80, reps: 5, RIR: 1 }] }]);
	await logWorkout(userId, bench2, [{ exerciseId: bench.id, name: bench.name, sets: [{ load: 85, reps: 5, RIR: 1 }] }]);

	const workoutStartedAt = new Date(now.getTime() + 1_000);
	const res = await caller.workouts.recordBests({
		exerciseNames: [bench.name, squat.name],
		workoutStartedAt,
		timeZone: 'UTC'
	});
	const baselineMap = new Map(res.baselines);

	// Squat: 105 stays quiet against earlier today's 110; 115 wins with prev = yesterday's 100
	const squatBase = baselineMap.get(squat.name)!;
	expect(
		evaluateLiveExerciseRecords({
			exercise: {
				exerciseId: squat.id,
				name: squat.name,
				weightUnit: 'KG',
				bodyweightFraction: null,
				sets: [{ load: 105, reps: 5, RIR: 1, skipped: false, uiSetIndex: 0, miniSets: [] }],
				exercise: { name: squat.name, repsOnly: false, assisted: false, distanceUnit: null }
			},
			userBodyweightKg: 80,
			baseline: squatBase,
			homeWeightUnit: res.homeWeightUnit,
			assistanceWeightSetIds: new Set(res.assistanceWeightSetIds)
		}).allItems
	).toEqual([]);

	const squatWin = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: squat.id,
			name: squat.name,
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [{ load: 115, reps: 5, RIR: 1, skipped: false, uiSetIndex: 0, miniSets: [] }],
			exercise: { name: squat.name, repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline: squatBase,
		homeWeightUnit: res.homeWeightUnit,
		assistanceWeightSetIds: new Set(res.assistanceWeightSetIds)
	});
	expect(squatWin.allItems.find((i) => i.type === 'weight')).toMatchObject({
		valueKg: 115,
		prevValueKg: 100
	});

	// Bench: first-day baseline 80, saved today 85; live 90 wins with prev 80
	const benchBase = baselineMap.get(bench.name)!;
	const benchWin = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: bench.id,
			name: bench.name,
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [{ load: 90, reps: 5, RIR: 1, skipped: false, uiSetIndex: 0, miniSets: [] }],
			exercise: { name: bench.name, repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline: benchBase,
		homeWeightUnit: res.homeWeightUnit,
		assistanceWeightSetIds: new Set(res.assistanceWeightSetIds)
	});
	const benchWeight = benchWin.allItems.find((i) => i.type === 'weight');
	expect(benchWeight).toMatchObject({ valueKg: 90, prevValueKg: 80 });

	// Now save workout #3 for bench (90) and verify parity with stats.profileRecords & stats.personalRecords
	await logWorkout(userId, new Date(now.getTime() - 1_000), [
		{ exerciseId: bench.id, name: bench.name, sets: [{ load: 90, reps: 5, RIR: 1 }] }
	]);
	const profile = await caller.stats.profileRecords({ timeZone: 'UTC' });
	const profileBench = profile.groups.flatMap((g) => g.exercises).find((e) => e.name === bench.name)!;
	expect(profileBench.medals.find((m) => m.type === 'weight')?.item).toMatchObject({
		type: 'weight',
		valueKg: 90,
		prevValueKg: 80
	});

	const anchor = new Date(now.getTime() + 60_000);
	const dash = await caller.stats.personalRecords({
		from: personalRecordsWindow(anchor).from,
		to: personalRecordsWindow(anchor).to,
		utcOffsetMinutes: 0,
		days: personalRecordsDays(anchor)
	});
	const dashBench = dash.rows.find((r) => r.kind === 'exercise' && r.exerciseName === bench.name);
	expect(dashBench?.kind === 'exercise' && dashBench.items.find((i) => i.type === 'weight')).toMatchObject({
		type: 'weight',
		valueKg: 90,
		prevValueKg: 80
	});
	// Sanity: pure computePersonalRecords helper imported cleanly
	expect(typeof computePersonalRecords).toBe('function');
});

test('archived lookup, legacy exerciseId: null isolation, future cutoff, cross-user isolation, and constructor safety', async () => {
	const { userId, caller } = await makeUser('KG');
	const other = await makeUser('KG');

	const archivedEx = await prisma.exercise.create({
		data: { userId, name: 'Archived curl', targetMuscleGroup: 'Biceps', archived: true }
	});
	const twinLinked = await prisma.exercise.create({
		data: { userId, name: 'Twin press', targetMuscleGroup: 'Chest' }
	});
	const ctorEx = await prisma.exercise.create({
		data: { userId, name: 'constructor', targetMuscleGroup: 'Abs' }
	});
	const otherUserEx = await prisma.exercise.create({
		data: { userId: other.userId, name: 'Archived curl', targetMuscleGroup: 'Biceps' }
	});

	// Archived curl history for user (20 kg) vs huge lift for OTHER user (500 kg)
	await logWorkout(userId, daysAgo(5), [
		{ exerciseId: archivedEx.id, name: archivedEx.name, sets: [{ load: 20, reps: 10 }] }
	]);
	await logWorkout(other.userId, daysAgo(4), [
		{ exerciseId: otherUserEx.id, name: otherUserEx.name, sets: [{ load: 500, reps: 10 }] }
	]);

	// Future-dated workout for user (must be ignored by cutoff!)
	await logWorkout(userId, daysAgo(-3), [
		{ exerciseId: archivedEx.id, name: archivedEx.name, sets: [{ load: 300, reps: 10 }] }
	]);

	// Legacy unlinked row with same name as twinLinked (huge 250 kg) -> MUST NOT bleed into twinLinked
	await logWorkout(userId, daysAgo(6), [{ exerciseId: null, name: 'Twin press', sets: [{ load: 250, reps: 5 }] }]);
	await logWorkout(userId, daysAgo(3), [
		{ exerciseId: twinLinked.id, name: 'Twin press', sets: [{ load: 60, reps: 5 }] }
	]);

	// Legacy unlinked row matching a BRAND-NEW exercise name (not in Exercise table) -> MUST return empty baseline
	await logWorkout(userId, daysAgo(6), [{ exerciseId: null, name: 'Brand new name', sets: [{ load: 99, reps: 5 }] }]);

	// Exercise named "constructor" must serialize cleanly through superjson
	await logWorkout(userId, daysAgo(4), [
		{ exerciseId: ctorEx.id, name: 'constructor', sets: [{ load: 15, reps: 12 }] }
	]);

	const res = await caller.workouts.recordBests({
		exerciseNames: ['Archived curl', 'Twin press', 'Brand new name', 'constructor'],
		workoutStartedAt: new Date(),
		timeZone: 'UTC'
	});
	const map = new Map(res.baselines);

	// Archived resolves by exact name and ignores both other user and future workout
	expect(map.get('Archived curl')?.exerciseId).toBe(archivedEx.id);
	expect(map.get('Archived curl')?.preDayBests.weight?.value).toBe(20);

	// Linked exercise ignores legacy exerciseId: null row with same name
	expect(map.get('Twin press')?.exerciseId).toBe(twinLinked.id);
	expect(map.get('Twin press')?.preDayBests.weight?.value).toBe(60);

	// Brand-new name (no Exercise row) never links to legacy exerciseId: null row
	expect(map.get('Brand new name')?.exerciseId).toBeNull();
	expect(map.get('Brand new name')?.throughTodayBests).toEqual({});

	// "constructor" serialized safely
	expect(map.get('constructor')?.exerciseId).toBe(ctorEx.id);
	expect(map.get('constructor')?.preDayBests.weight?.value).toBe(15);
});
