import { test, expect } from '@playwright/test';
import { createId } from '@paralleldrive/cuid2';
import { config } from 'dotenv';
config();
import { prisma } from '../../src/lib/prisma';
import { createCaller } from '../../src/lib/trpc/router';
import { personalRecordsDays, personalRecordsWindow } from '../../src/lib/utils/personalRecords';
import { evaluateDraftRecordViews } from '../../src/lib/utils/liveWorkoutRecords';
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
	options: { id?: string; userBodyweight?: number } = {}
) {
	return prisma.workout.create({
		data: {
			...(options.id ? { id: options.id } : {}),
			userId,
			userBodyweight: options.userBodyweight ?? 80,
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

test('workouts.recordBests matches stats.profileRecords and stats.personalRecords across first-day, same-day, and backdated history', async () => {
	const { userId, caller } = await makeUser('KG');
	const bench = await prisma.exercise.create({
		data: { userId, name: 'Barbell bench', targetMuscleGroup: 'Chest' }
	});
	const squat = await prisma.exercise.create({
		data: { userId, name: 'High-bar squat', targetMuscleGroup: 'Quads' }
	});
	const backdatedEx = await prisma.exercise.create({
		data: { userId, name: 'Backdated press', targetMuscleGroup: 'Chest' }
	});

	await logWorkout(userId, daysAgo(1, 10), [
		{ exerciseId: squat.id, name: 'Old squat name', sets: [{ load: 100, reps: 5, RIR: 1 }] }
	]);
	const now = new Date();
	const squatTodayAt = daysAgo(0, 0, 10);
	const squatToday = squatTodayAt.getTime() >= now.getTime() ? new Date(now.getTime() - 15_000) : squatTodayAt;
	await logWorkout(userId, squatToday, [
		{ exerciseId: squat.id, name: squat.name, sets: [{ load: 110, reps: 5, RIR: 1 }] }
	]);

	const w1At = daysAgo(0, 0, 5);
	const w2At = daysAgo(0, 0, 15);
	const bench1 = w1At.getTime() >= now.getTime() ? new Date(now.getTime() - 20_000) : w1At;
	const bench2 = w2At.getTime() >= now.getTime() ? new Date(now.getTime() - 10_000) : w2At;
	await logWorkout(userId, bench1, [{ exerciseId: bench.id, name: bench.name, sets: [{ load: 80, reps: 5, RIR: 1 }] }]);
	await logWorkout(userId, bench2, [{ exerciseId: bench.id, name: bench.name, sets: [{ load: 85, reps: 5, RIR: 1 }] }]);

	// Backdated case: Day -4 = 100, Day -2 = 105.001 (sub-display later gain) -> draft on Day -3 = 105 keeps Profile medal!
	await logWorkout(userId, daysAgo(4, 10), [
		{ exerciseId: backdatedEx.id, name: backdatedEx.name, sets: [{ load: 100, reps: 5, RIR: 1 }] }
	]);
	await logWorkout(userId, daysAgo(2, 10), [
		{ exerciseId: backdatedEx.id, name: backdatedEx.name, sets: [{ load: 105.001, reps: 5, RIR: 1 }] }
	]);

	const anchor = new Date(now.getTime() + 60_000);
	const dashboardWindow = personalRecordsWindow(anchor);
	const dashboardDays = personalRecordsDays(anchor);
	const draftStartedAt = new Date(now.getTime() - 5_000);

	const res = await caller.workouts.recordBests({
		exerciseNames: [bench.name, squat.name],
		workoutStartedAt: draftStartedAt,
		timeZone: 'UTC',
		clientId: createId(),
		dashboardFrom: dashboardWindow.from,
		dashboardTo: dashboardWindow.to,
		utcOffsetMinutes: 0,
		days: dashboardDays
	});

	expect(res.clientWorkoutSaved).toBe(false);
	expect(res.dashboardCutoffCovered).toBe(true);

	const evalSquat105 = evaluateDraftRecordViews({
		clientId: 'draft-sq-105',
		startedAt: draftStartedAt,
		userBodyweightKg: 80,
		exercises: [
			{
				name: squat.name,
				targetMuscleGroup: 'Quads',
				customMuscleGroup: null,
				bodyweightFraction: null,
				weightUnit: 'KG',
				weightSetId: null,
				setType: 'Straight',
				repRangeStart: 5,
				repRangeEnd: 10,
				changeType: null,
				changeAmount: null,
				note: null,
				sets: [{ reps: 5, load: 105, RIR: 1, skipped: false, completed: true, miniSets: [] }]
			}
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map(res.resolvedExercises),
		homeWeightUnit: res.homeWeightUnit,
		assistanceWeightSetIds: new Set(res.assistanceWeightSetIds),
		profileInitialBests: new Map(res.profileInitialBests),
		dashboardInitialBests: new Map(res.dashboardInitialBests),
		recentWorkouts: res.recentWorkouts,
		timeZone: 'UTC',
		serverNow: res.serverNow,
		clientWorkoutSaved: res.clientWorkoutSaved,
		dashboardWindow,
		dashboardDays,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: res.dashboardCutoffCovered
	});
	expect(evalSquat105.totalMedalCount).toBe(0);

	const evalBench90 = evaluateDraftRecordViews({
		clientId: 'draft-b-90',
		startedAt: draftStartedAt,
		userBodyweightKg: 80,
		exercises: [
			{
				name: bench.name,
				targetMuscleGroup: 'Chest',
				customMuscleGroup: null,
				bodyweightFraction: null,
				weightUnit: 'KG',
				weightSetId: null,
				setType: 'Straight',
				repRangeStart: 5,
				repRangeEnd: 10,
				changeType: null,
				changeAmount: null,
				note: null,
				sets: [{ reps: 5, load: 90, RIR: 1, skipped: false, completed: true, miniSets: [] }]
			}
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map(res.resolvedExercises),
		homeWeightUnit: res.homeWeightUnit,
		assistanceWeightSetIds: new Set(res.assistanceWeightSetIds),
		profileInitialBests: new Map(res.profileInitialBests),
		dashboardInitialBests: new Map(res.dashboardInitialBests),
		recentWorkouts: res.recentWorkouts,
		timeZone: 'UTC',
		serverNow: res.serverNow,
		clientWorkoutSaved: res.clientWorkoutSaved,
		dashboardWindow,
		dashboardDays,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: res.dashboardCutoffCovered
	});
	expect(evalBench90.liveByExerciseIndex.get(0)?.allItems.find((i) => i.type === 'weight')).toMatchObject({
		valueKg: 90,
		prevValueKg: 80
	});

	// Check backdated 105 draft keeps Profile medal despite later 105.001
	const backRes = await caller.workouts.recordBests({
		exerciseNames: [backdatedEx.name],
		workoutStartedAt: daysAgo(3, 10),
		timeZone: 'UTC',
		clientId: createId(),
		dashboardFrom: dashboardWindow.from,
		dashboardTo: dashboardWindow.to,
		utcOffsetMinutes: 0,
		days: dashboardDays
	});
	const evalBack = evaluateDraftRecordViews({
		clientId: 'draft-back-105',
		startedAt: daysAgo(3, 10),
		userBodyweightKg: 80,
		exercises: [
			{
				name: backdatedEx.name,
				targetMuscleGroup: 'Chest',
				customMuscleGroup: null,
				bodyweightFraction: null,
				weightUnit: 'KG',
				weightSetId: null,
				setType: 'Straight',
				repRangeStart: 5,
				repRangeEnd: 10,
				changeType: null,
				changeAmount: null,
				note: null,
				sets: [{ reps: 5, load: 105, RIR: 1, skipped: false, completed: true, miniSets: [] }]
			}
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map(backRes.resolvedExercises),
		homeWeightUnit: backRes.homeWeightUnit,
		assistanceWeightSetIds: new Set(backRes.assistanceWeightSetIds),
		profileInitialBests: new Map(backRes.profileInitialBests),
		dashboardInitialBests: new Map(backRes.dashboardInitialBests),
		recentWorkouts: backRes.recentWorkouts,
		timeZone: 'UTC',
		serverNow: backRes.serverNow,
		clientWorkoutSaved: backRes.clientWorkoutSaved,
		dashboardWindow,
		dashboardDays,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: backRes.dashboardCutoffCovered
	});
	expect(evalBack.summaryEntries[0]?.items.find((i) => i.item.type === 'weight')).toMatchObject({
		onProfile: true,
		onDashboard: true
	});

	// Save bench 90 and verify parity with stats.profileRecords & stats.personalRecords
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

	const dash = await caller.stats.personalRecords({
		from: dashboardWindow.from,
		to: dashboardWindow.to,
		utcOffsetMinutes: 0,
		days: dashboardDays
	});
	const dashBench = dash.rows.find((r) => r.kind === 'exercise' && r.exerciseName === bench.name);
	expect(dashBench?.kind === 'exercise' && dashBench.items.find((i) => i.type === 'weight')).toMatchObject({
		type: 'weight',
		valueKg: 90,
		prevValueKg: 80
	});
});

test('archived lookup, legacy null isolation, independent clientWorkoutSaved, future cutoff, cross-user isolation, and constructor safety', async () => {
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
	// Legacy unlinked row with same name as twinLinked
	await logWorkout(userId, daysAgo(6), [{ exerciseId: null, name: 'Twin press', sets: [{ load: 250, reps: 5 }] }]);
	await logWorkout(userId, daysAgo(3), [
		{ exerciseId: twinLinked.id, name: 'Twin press', sets: [{ load: 60, reps: 5 }] }
	]);
	await logWorkout(userId, daysAgo(6), [{ exerciseId: null, name: 'Brand new name', sets: [{ load: 99, reps: 5 }] }]);
	await logWorkout(userId, daysAgo(4), [
		{ exerciseId: ctorEx.id, name: 'constructor', sets: [{ load: 15, reps: 12 }] }
	]);

	// Independent account-wide clientWorkoutSaved (even with empty/unmatched exercise list)
	const savedClientId = createId();
	await logWorkout(userId, daysAgo(1), [], { id: savedClientId });
	const otherClientId = createId();
	await logWorkout(other.userId, daysAgo(1), [], { id: otherClientId });

	const win = personalRecordsWindow(new Date());
	const savedCheck = await caller.workouts.recordBests({
		exerciseNames: [],
		workoutStartedAt: new Date(),
		timeZone: 'UTC',
		clientId: savedClientId,
		dashboardFrom: win.from,
		dashboardTo: win.to
	});
	expect(savedCheck.clientWorkoutSaved).toBe(true);

	const otherCheck = await caller.workouts.recordBests({
		exerciseNames: [],
		workoutStartedAt: new Date(),
		timeZone: 'UTC',
		clientId: otherClientId,
		dashboardFrom: win.from,
		dashboardTo: win.to
	});
	expect(otherCheck.clientWorkoutSaved).toBe(false);

	// Dashboard cutoff > 24h in future -> dashboardCutoffCovered is false
	const farFutureFrom = new Date(Date.now() + 2 * 24 * 3600_000);
	const farFutureTo = new Date(Date.now() + 3 * 24 * 3600_000);
	const farCheck = await caller.workouts.recordBests({
		exerciseNames: ['Archived curl'],
		workoutStartedAt: new Date(),
		timeZone: 'UTC',
		dashboardFrom: farFutureFrom,
		dashboardTo: farFutureTo
	});
	expect(farCheck.dashboardCutoffCovered).toBe(false);

	const res = await caller.workouts.recordBests({
		exerciseNames: ['Archived curl', 'Twin press', 'Brand new name', 'constructor'],
		workoutStartedAt: new Date(),
		timeZone: 'UTC',
		dashboardFrom: win.from,
		dashboardTo: win.to
	});
	const resolved = new Map(res.resolvedExercises);
	expect(resolved.get('Archived curl')?.exerciseId).toBe(archivedEx.id);
	expect(resolved.get('Twin press')?.exerciseId).toBe(twinLinked.id);
	expect(resolved.get('Brand new name')?.exerciseId).toBeNull();
	expect(resolved.get('constructor')?.exerciseId).toBe(ctorEx.id);

	// Verify Archived curl history excludes future 300 kg and other user's 500 kg
	const archLoads = res.recentWorkouts
		.flatMap((w) => w.workoutExercises)
		.filter((e) => e.exerciseId === archivedEx.id)
		.flatMap((e) => e.sets.map((s) => s.load));
	expect(archLoads).toEqual([20]);

	// Verify Twin press excludes legacy null 250 kg row
	const twinLoads = res.recentWorkouts
		.flatMap((w) => w.workoutExercises)
		.filter((e) => e.exerciseId === twinLinked.id)
		.flatMap((e) => e.sets.map((s) => s.load));
	expect(twinLoads).toEqual([60]);
});

test('single saved workout with merged KG (5 reps) and LEVEL (8 reps) occurrences awards no PR on Profile or Dashboard', async () => {
	const { userId, caller } = await makeUser('KG');
	const merged = await prisma.exercise.create({
		data: { userId, name: 'Merged cable row', targetMuscleGroup: 'Lats' }
	});

	await logWorkout(userId, daysAgo(1, 10), [
		{
			exerciseId: merged.id,
			name: merged.name,
			targetMuscleGroup: 'Lats',
			weightUnit: 'KG',
			sets: [{ load: 50, reps: 5, RIR: 1 }]
		},
		{
			exerciseId: merged.id,
			name: merged.name,
			targetMuscleGroup: 'Lats',
			weightUnit: 'LEVEL',
			sets: [{ load: 4, reps: 8, RIR: 0 }]
		}
	]);

	const profile = await caller.stats.profileRecords({ timeZone: 'UTC' });
	const profileMerged = profile.groups.flatMap((g) => g.exercises).find((e) => e.exerciseId === merged.id);
	expect(profileMerged).toBeUndefined();

	const anchor = new Date(Date.now() + 60_000);
	const dash = await caller.stats.personalRecords({
		from: personalRecordsWindow(anchor).from,
		to: personalRecordsWindow(anchor).to,
		utcOffsetMinutes: 0,
		days: personalRecordsDays(anchor)
	});
	const dashMerged = dash.rows.find((r) => r.kind === 'exercise' && r.exerciseKey === `id:${merged.id}`);
	expect(dashMerged).toBeUndefined();
});

test('workouts.create rejects INT4 overflow on set reps and mini-set RIR with BAD_REQUEST instead of 500', async () => {
	const { userId, caller } = await makeUser('KG');
	const makeInput = (reps: number, miniRir: number) => ({
		clientId: createId(),
		timeZone: 'UTC',
		workoutData: {
			startedAt: new Date(Date.now() - 60_000),
			endedAt: new Date(),
			userBodyweight: 80,
			routineName: null,
			countsForProgression: true
		},
		workoutExercises: [
			{
				exerciseIndex: 0,
				name: 'Overflow bench',
				targetMuscleGroup: 'Chest' as const,
				customMuscleGroup: null,
				bodyweightFraction: null,
				setType: 'Drop' as const,
				repRangeStart: 5,
				repRangeEnd: 10,
				weightUnit: 'KG' as const
			}
		],
		workoutExercisesSets: [[{ setIndex: 0, reps, load: 110, RIR: 1, skipped: false }]],
		workoutExercisesMiniSets: [[[{ miniSetIndex: 0, reps: 3, load: 80, RIR: miniRir }]]]
	});

	await expect(caller.workouts.create(makeInput(2_147_483_648, 0))).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'Overflow bench, set 1: reps must be a whole number'
	});
	await expect(caller.workouts.create(makeInput(5, 2_147_483_648))).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'Overflow bench, set 1 mini-set 1: RIR must be a whole number'
	});

	const count = await prisma.workout.count({ where: { userId } });
	expect(count).toBe(0);
});

test('workouts.create and workouts.editById reject over-cap KG, LB, LEVEL, and mini-set loads with unit-named BAD_REQUEST', async () => {
	const { userId, caller } = await makeUser('KG');
	const makeInput = (
		name: string,
		weightUnit: 'KG' | 'LB' | 'LEVEL',
		load: number,
		miniLoad = 0,
		withMini = false
	) => ({
		clientId: createId(),
		timeZone: 'UTC',
		workoutData: {
			startedAt: new Date(Date.now() - 60_000),
			endedAt: new Date(),
			userBodyweight: 80,
			routineName: null,
			countsForProgression: true
		},
		workoutExercises: [
			{
				exerciseIndex: 0,
				name,
				targetMuscleGroup: 'Chest' as const,
				customMuscleGroup: null,
				bodyweightFraction: null,
				setType: withMini ? ('Drop' as const) : ('Straight' as const),
				repRangeStart: 5,
				repRangeEnd: 10,
				weightUnit
			}
		],
		workoutExercisesSets: [[{ setIndex: 0, reps: 5, load, RIR: 1, skipped: false }]],
		workoutExercisesMiniSets: [withMini ? [[{ miniSetIndex: 0, reps: 3, load: miniLoad, RIR: 0 }]] : [[]]]
	});

	await expect(caller.workouts.create(makeInput('Heavy KG', 'KG', 10_001))).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'Heavy KG, set 1: load must be at most 10,000 kg'
	});
	await expect(caller.workouts.create(makeInput('Heavy LB', 'LB', 10_001))).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'Heavy LB, set 1: load must be at most 22,046 lb'
	});
	await expect(caller.workouts.create(makeInput('High level', 'LEVEL', 10_001))).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'High level, set 1: level must be at most 10,000'
	});
	await expect(caller.workouts.create(makeInput('Drop KG', 'KG', 100, 10_001, true))).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'Drop KG, set 1 mini-set 1: load must be at most 10,000 kg'
	});

	// Editing an already-stored past workout with an over-cap load refuses with the set-identifying message
	const ex = await prisma.exercise.create({ data: { userId, name: 'Legacy heavy', targetMuscleGroup: 'Chest' } });
	const workout = await prisma.workout.create({
		data: {
			userId,
			startedAt: new Date(Date.now() - 86_400_000),
			endedAt: new Date(Date.now() - 86_300_000),
			userBodyweight: 80,
			workoutExercises: {
				create: {
					exerciseId: ex.id,
					exerciseIndex: 0,
					name: ex.name,
					targetMuscleGroup: 'Chest',
					setType: 'Straight',
					repRangeStart: 5,
					repRangeEnd: 10,
					weightUnit: 'KG',
					sets: { create: { setIndex: 0, reps: 5, load: 1e307, RIR: 0, skipped: false } }
				}
			}
		}
	});
	await expect(
		caller.workouts.editById({
			id: workout.id,
			endedAt: workout.endedAt,
			data: makeInput('Legacy heavy', 'KG', 1e307)
		})
	).rejects.toMatchObject({
		code: 'BAD_REQUEST',
		message: 'Legacy heavy, set 1: load must be at most 10,000 kg'
	});
});
