import { test, expect } from '@playwright/test';
import {
	computePersonalRecords,
	dayKeyInTimeZone,
	foldWorkoutsIntoBests,
	formatPersonalRecordItem,
	sameWhenShown,
	walkExercisePersonalRecords,
	type PersonalRecordWorkout
} from '../../src/lib/utils/personalRecords';
import { evaluateDraftRecordViews, type ResolvedServerExercise } from '../../src/lib/utils/liveWorkoutRecords';
import { estimatedOneRepMax } from '../../src/lib/utils/oneRepMax';
import {
	hasInvalidTickedDraftSet,
	isValidCanonicalLoad,
	isValidDisplayLoad,
	projectExerciseForSave
} from '../../src/lib/utils/workoutSaveProjection';
import {
	PERSONAL_RECORDS_CACHE_VERSION,
	readPersonalRecordsCache,
	personalRecordsCacheKey
} from '../../src/routes/dashboard/personalRecordsCache';
import type { WorkoutExerciseInProgress } from '../../src/lib/utils/workoutUtils';

const WINDOW = {
	from: new Date(Date.UTC(2026, 11, 1, 0, 0, 0)),
	to: new Date(Date.UTC(2026, 11, 8, 0, 0, 0))
};

function makeSet(load: number, reps: number, RIR = 0, extra: Record<string, unknown> = {}) {
	return { load, reps, RIR, skipped: false, miniSets: [], ...extra };
}

function makeDraftExercise(
	name: string,
	sets: WorkoutExerciseInProgress['sets'],
	extra: Partial<WorkoutExerciseInProgress> = {}
): WorkoutExerciseInProgress {
	return {
		name,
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
		sets,
		...extra
	};
}

function makeResolved(overrides: Partial<ResolvedServerExercise> = {}): ResolvedServerExercise {
	return {
		exerciseId: 'ex-1',
		name: 'Bench',
		bodyweightFraction: null,
		repsOnly: false,
		assisted: false,
		measure: 'Reps',
		distanceUnit: 'KM',
		...overrides
	};
}

function makeWorkout(
	id: string,
	startedAt: Date,
	exercises: Array<{
		exerciseId?: string | null;
		name: string;
		weightUnit?: 'KG' | 'LB' | 'LEVEL';
		bodyweightFraction?: number | null;
		weightSetId?: string | null;
		sets: ReturnType<typeof makeSet>[];
		exercise?: {
			name: string;
			repsOnly: boolean;
			assisted: boolean;
			distanceUnit: 'KM' | 'MI' | 'M' | 'FT' | null;
		} | null;
	}>,
	userBodyweight = 80
): PersonalRecordWorkout {
	return {
		id,
		startedAt,
		userBodyweight,
		workoutExercises: exercises.map((ex) => ({
			exerciseId: ex.exerciseId ?? 'ex-1',
			name: ex.name,
			weightUnit: ex.weightUnit ?? 'KG',
			bodyweightFraction: ex.bodyweightFraction ?? null,
			weightSetId: ex.weightSetId ?? null,
			sets: ex.sets,
			exercise: ex.exercise ?? { name: ex.name, repsOnly: false, assisted: false, distanceUnit: null }
		}))
	};
}

test('first-day same-day improvements merge 100 -> 105 -> 110 into 110 prev 100 and emit no milestones', () => {
	const dayKeyOf = dayKeyInTimeZone('UTC');
	const w1 = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 8, 0)), [{ name: 'Bench', sets: [makeSet(100, 5, 1)] }]);
	const w2 = makeWorkout('w2', new Date(Date.UTC(2026, 11, 2, 13, 0)), [{ name: 'Bench', sets: [makeSet(105, 5, 1)] }]);

	const walkedOnly = walkExercisePersonalRecords([w1], WINDOW, { dayKeyOf });
	expect(walkedOnly).toHaveLength(0);

	// 10 workouts in partial walk must still emit zero milestone rows
	const tenWorkouts = Array.from({ length: 10 }, (_, i) =>
		makeWorkout(`mw-${i}`, new Date(Date.UTC(2026, 11, 1, i, 0)), [{ name: 'Bench', sets: [makeSet(80, 5, 1)] }])
	);
	expect(walkExercisePersonalRecords(tenWorkouts, WINDOW, { dayKeyOf }).every((r) => r.kind === 'exercise')).toBe(true);

	const res = evaluateDraftRecordViews({
		clientId: 'draft-w3',
		startedAt: new Date(Date.UTC(2026, 11, 2, 18, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [w1, w2],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 19, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(res.liveByExerciseIndex.get(0)?.allItems.find((i) => i.type === 'weight')).toMatchObject({
		type: 'weight',
		valueKg: 110,
		prevValueKg: 100,
		prevDayKey: '2026-12-02'
	});
	expect(res.summaryEntries[0].items.find((i) => i.item.type === 'weight')).toMatchObject({
		onProfile: true,
		onDashboard: true,
		suppressLiveAlert: false
	});
});

test('both retime guards: 110 retimed before first-ever 100 and 105 retimed before 115 stay quiet', () => {
	const firstEver100 = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ name: 'Squat', sets: [makeSet(100, 5, 1)] }
	]);
	const resolved = new Map([['Squat', makeResolved({ name: 'Squat' })]]);

	const retimed110 = evaluateDraftRecordViews({
		clientId: 'draft-early-110',
		startedAt: new Date(Date.UTC(2026, 11, 2, 8, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Squat', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [firstEver100],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(retimed110.totalMedalCount).toBe(0);
	expect(retimed110.liveByExerciseIndex.size).toBe(0);

	const saved115 = makeWorkout('w2', new Date(Date.UTC(2026, 11, 2, 11, 0)), [
		{ name: 'Squat', sets: [makeSet(115, 5, 1)] }
	]);
	const retimed105 = evaluateDraftRecordViews({
		clientId: 'draft-mid-105',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 30)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Squat', [{ reps: 5, load: 105, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [firstEver100, saved115],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(retimed105.totalMedalCount).toBe(0);
	expect(retimed105.liveByExerciseIndex.size).toBe(0);
});

test('Profile-vs-Dashboard counterexample: 09:00=100, 10:00 draft=105, 11:00 saved=115, serverNow=12:00, phoneNow=10:30', () => {
	const saved09 = makeWorkout('w-09', new Date(Date.UTC(2026, 11, 2, 9, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const saved11 = makeWorkout('w-11', new Date(Date.UTC(2026, 11, 2, 11, 0)), [
		{ name: 'Bench', sets: [makeSet(115, 5, 1)] }
	]);

	const res = evaluateDraftRecordViews({
		clientId: 'draft-10',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 105, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [saved09, saved11],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: {
			from: new Date(Date.UTC(2026, 10, 26, 0, 0)),
			to: new Date(Date.UTC(2026, 11, 2, 10, 30))
		},
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(res.liveByExerciseIndex.size).toBe(0);
	const weightItem = res.summaryEntries[0]?.items.find((i) => i.item.type === 'weight');
	expect(weightItem).toMatchObject({ onProfile: false, onDashboard: true });
	expect(weightItem?.item).toMatchObject({ valueKg: 105, prevValueKg: 100 });
});

test('reverse clock skew and future cutoff separate Profile from Dashboard accurately', () => {
	const prior = makeWorkout('w-0', new Date(Date.UTC(2026, 11, 1, 9, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const resolved = new Map([['Bench', makeResolved()]]);

	// Draft at 10:15, serverNow=10:00, phoneNow=10:30 -> Dashboard only
	const skew = evaluateDraftRecordViews({
		clientId: 'draft-skew',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 15)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: {
			from: new Date(Date.UTC(2026, 10, 26, 0, 0)),
			to: new Date(Date.UTC(2026, 11, 2, 10, 30))
		},
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(skew.liveByExerciseIndex.size).toBe(0);
	expect(skew.summaryEntries[0].items.every((i) => !i.onProfile && i.onDashboard)).toBe(true);

	// Future draft past both serverNow & phoneNow -> nothing
	const future = evaluateDraftRecordViews({
		clientId: 'draft-future',
		startedAt: new Date(Date.UTC(2026, 11, 2, 15, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 120, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: {
			from: new Date(Date.UTC(2026, 10, 26, 0, 0)),
			to: new Date(Date.UTC(2026, 11, 2, 10, 30))
		},
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(future.totalMedalCount).toBe(0);
});

test('backdated 105 keeps Profile medal when later Day 3 workout is only 105.001 (sub-display gain)', () => {
	const d1 = makeWorkout('w1', new Date(Date.UTC(2026, 11, 1, 10, 0)), [{ name: 'Bench', sets: [makeSet(100, 5, 1)] }]);
	const d3 = makeWorkout('w3', new Date(Date.UTC(2026, 11, 3, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(105.001, 5, 1)] }
	]);

	const res = evaluateDraftRecordViews({
		clientId: 'draft-d2',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 105, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [d1, d3],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 4, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(res.liveByExerciseIndex.get(0)?.allItems.find((i) => i.type === 'weight')).toMatchObject({
		valueKg: 105,
		prevValueKg: 100
	});
	expect(res.summaryEntries[0].items.find((i) => i.item.type === 'weight')).toMatchObject({
		onProfile: true,
		onDashboard: true,
		suppressLiveAlert: false
	});
});

test('historical draft outside 7-day Dashboard window is Profile only', () => {
	const d1 = makeWorkout('w1', new Date(Date.UTC(2026, 10, 1, 10, 0)), [{ name: 'Bench', sets: [makeSet(100, 5, 1)] }]);
	const res = evaluateDraftRecordViews({
		clientId: 'draft-old',
		startedAt: new Date(Date.UTC(2026, 10, 10, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: foldWorkoutsIntoBests([d1], dayKeyInTimeZone('UTC'), new Set()),
		dashboardInitialBests: foldWorkoutsIntoBests([d1], dayKeyInTimeZone('UTC'), new Set()),
		recentWorkouts: [],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 5, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(res.summaryEntries[0].items.every((i) => i.onProfile && !i.onDashboard)).toBe(true);
});

test('tiny raw same-day gain (105 -> 105.001) suppresses live alert while keeping Finish stored attribution', () => {
	const yesterday = makeWorkout('w0', new Date(Date.UTC(2026, 11, 1, 10, 0)), [
		{ name: 'Squat', sets: [makeSet(100, 5, 1)] }
	]);
	const earlierToday = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 9, 0)), [
		{ name: 'Squat', sets: [makeSet(105, 5, 1)] }
	]);

	const res = evaluateDraftRecordViews({
		clientId: 'draft-tiny',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Squat', [{ reps: 5, load: 105.001, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Squat', makeResolved({ name: 'Squat' })]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [yesterday, earlierToday],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(res.liveByExerciseIndex.get(0)?.allItems.find((i) => i.type === 'weight')).toBeUndefined();
	expect(res.summaryEntries[0]?.items.find((i) => i.item.type === 'weight')).toMatchObject({
		onProfile: true,
		onDashboard: true,
		suppressLiveAlert: true
	});
});

test('equal-startedAt tie-break with real clientId matches computePersonalRecords', () => {
	const at = new Date(Date.UTC(2026, 11, 2, 10, 0));
	const saved = makeWorkout('bbb-saved', at, [{ name: 'Bench', sets: [makeSet(100, 5, 1)] }]);
	const resolved = new Map([['Bench', makeResolved()]]);

	// 'aaa-draft' < 'bbb-saved' -> draft goes FIRST (sets baseline 110, earns 0 medals)
	const earlierId = evaluateDraftRecordViews({
		clientId: 'aaa-draft',
		startedAt: at,
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [saved],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(earlierId.totalMedalCount).toBe(0);

	// 'zzz-draft' > 'bbb-saved' -> draft goes SECOND (110 beats 100!)
	const laterId = evaluateDraftRecordViews({
		clientId: 'zzz-draft',
		startedAt: at,
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [saved],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(laterId.liveByExerciseIndex.get(0)?.allItems.find((i) => i.type === 'weight')).toMatchObject({
		valueKg: 110,
		prevValueKg: 100
	});
});

test('duplicate exercise occurrences map provenance cleanly and clientWorkoutSaved suppresses duplicates', () => {
	const prior = makeWorkout('w0', new Date(Date.UTC(2026, 11, 1, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const resolved = new Map([['Bench', makeResolved()]]);
	const exercises = [
		makeDraftExercise('Bench', [{ reps: 5, load: 90, RIR: 1, skipped: false, completed: true, miniSets: [] }]),
		makeDraftExercise('Bench', [{ reps: 5, load: 115, RIR: 1, skipped: false, completed: true, miniSets: [] }])
	];

	const res = evaluateDraftRecordViews({
		clientId: 'draft-dup',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises,
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(res.liveByExerciseIndex.get(0)).toBeUndefined();
	expect(
		res.liveByExerciseIndex
			.get(1)
			?.setMedalsByIndex.get(0)
			?.map((i) => i.type)
	).toEqual(['1rm', 'weight', 'setVolume']);
	expect(res.summaryEntries).toHaveLength(1);

	const already = evaluateDraftRecordViews({
		clientId: 'draft-dup',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises,
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: resolved,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: true,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(already.alreadySaved).toBe(true);
	expect(already.totalMedalCount).toBe(0);
	expect(already.liveByExerciseIndex.size).toBe(0);
});

test('draft logging distance unit vs server display unit (KM -> MI quiet, reverse MI -> KM medals 4.828 km) and measure mismatch', () => {
	const prior = makeWorkout('w0', new Date(Date.UTC(2026, 11, 1, 10, 0)), [
		{
			exerciseId: 'run-1',
			name: 'Run',
			sets: [makeSet(0, 0, 0, { distanceMeters: 4500, timeSeconds: 1200 })],
			exercise: { name: 'Run', repsOnly: false, assisted: false, distanceUnit: 'MI' }
		}
	]);

	// KM draft logs 3 km (3000 m) while server displayUnit is MI -> 3000 m < 4500 m -> quiet!
	const kmToMi = evaluateDraftRecordViews({
		clientId: 'd-km-mi',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Run', [
				{ reps: 0, load: 0, RIR: 0, skipped: false, completed: true, timeSeconds: 900, distance: 3, miniSets: [] }
			])
		],
		measureOf: () => ({ measure: 'DistanceTime', distanceUnit: 'KM' }),
		resolvedByName: new Map([
			['Run', makeResolved({ exerciseId: 'run-1', name: 'Run', measure: 'DistanceTime', distanceUnit: 'MI' })]
		]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(kmToMi.totalMedalCount).toBe(0);

	// Reverse MI draft logs 3 mi (4828.032 m) while server displayUnit is KM -> beats 4500 m, formats 4.828 km!
	const miToKm = evaluateDraftRecordViews({
		clientId: 'd-mi-km',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Run', [
				{ reps: 0, load: 0, RIR: 0, skipped: false, completed: true, timeSeconds: 1200, distance: 3, miniSets: [] }
			])
		],
		measureOf: () => ({ measure: 'DistanceTime', distanceUnit: 'MI' }),
		resolvedByName: new Map([
			['Run', makeResolved({ exerciseId: 'run-1', name: 'Run', measure: 'DistanceTime', distanceUnit: 'KM' })]
		]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	const distItem = miToKm.liveByExerciseIndex.get(0)?.allItems[0];
	expect(distItem).toMatchObject({ type: 'distance' });
	expect(formatPersonalRecordItem(distItem!, 'KG', 'KM', true)).toEqual({
		valueText: 'Distance 4.828 km',
		prevText: '4.500 km',
		deltaText: '+0.328 km'
	});

	// Measure mismatch (draft Reps vs server DistanceTime) skips cleanly
	const mismatch = evaluateDraftRecordViews({
		clientId: 'd-mismatch',
		startedAt: new Date(Date.UTC(2026, 11, 2, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Run', [{ reps: 10, load: 100, RIR: 0, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([
			['Run', makeResolved({ exerciseId: 'run-1', name: 'Run', measure: 'DistanceTime', distanceUnit: 'KM' })]
		]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 2, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});
	expect(mismatch.measureMismatchIndices).toEqual([0]);
	expect(mismatch.totalMedalCount).toBe(0);
});

test('distance precision unifies sameWhenShown and formatPersonalRecordItem (4,998 m -> 5,000 m and whole km)', () => {
	const itemMetreGain = {
		type: 'distance' as const,
		valueMeters: 5000,
		prevValueMeters: 4998,
		prevAt: new Date(Date.UTC(2026, 11, 1)).toISOString(),
		prevDayKey: '2026-12-01'
	};
	expect(sameWhenShown(itemMetreGain, 'KG', 'KM')).toBe(false);
	expect(formatPersonalRecordItem(itemMetreGain, 'KG', 'KM', true)).toEqual({
		valueText: 'Distance 5.000 km',
		prevText: '4.998 km',
		deltaText: '+0.002 km'
	});

	const wholeKm = {
		type: 'distance' as const,
		valueMeters: 6000,
		prevValueMeters: 5000,
		prevAt: new Date(Date.UTC(2026, 11, 1)).toISOString(),
		prevDayKey: '2026-12-01'
	};
	expect(formatPersonalRecordItem(wholeKm, 'KG', 'KM', true)).toEqual({
		valueText: 'Distance 6 km',
		prevText: '5 km',
		deltaText: '+1 km'
	});
});

test('projectExerciseForSave keeps skipped [0,0,0] sets in save mode and excludes unticked sets/mini-sets in preview mode', () => {
	const strengthEx = makeDraftExercise(
		'Curl',
		[
			{
				reps: 10,
				load: 100,
				RIR: 1,
				skipped: true,
				completed: true,
				miniSets: [{ reps: 5, load: 50, RIR: 0, completed: true }]
			},
			{
				reps: 10,
				load: 45,
				RIR: 1,
				skipped: false,
				completed: true,
				miniSets: [
					{ reps: 5, load: 25, RIR: 0, completed: true },
					{ reps: 10, load: 25, RIR: 0, completed: false }
				]
			},
			{ reps: 10, load: 200, RIR: 0, skipped: false, completed: false, miniSets: [] }
		],
		{ weightUnit: 'LB', setType: 'Drop' }
	);

	const saved = projectExerciseForSave(strengthEx, { measure: 'Reps', distanceUnit: null }, 0, 'save');
	expect(saved.sets).toHaveLength(3);
	expect(saved.sets[0]).toMatchObject({ reps: 0, load: 0, RIR: 0, skipped: true, setIndex: 0 });
	expect(saved.miniSets[0][0]).toMatchObject({ reps: 0, load: 0, RIR: 0, miniSetIndex: 0 });

	const preview = projectExerciseForSave(strengthEx, { measure: 'Reps', distanceUnit: null }, 0, 'preview');
	expect(preview.sets).toHaveLength(1);
	expect(preview.sets[0].uiSetIndex).toBe(1);
	expect(preview.sets[0].miniSets).toHaveLength(1);
	expect(preview.sets[0].load).toBeCloseTo(45 * 0.45359237, 5);
	expect(preview.sets[0].miniSets[0].load).toBeCloseTo(25 * 0.45359237, 5);

	// Skipped cardio set keeps [0,0,0] and omits timeSeconds/distanceMeters in save mode
	const cardioEx = makeDraftExercise('Run', [
		{ reps: 0, load: 0, RIR: 0, skipped: true, completed: true, timeSeconds: 100, distance: 1, miniSets: [] },
		{ reps: 0, load: 0, RIR: 0, skipped: false, completed: true, timeSeconds: 1200, distance: 5, miniSets: [] }
	]);
	const savedCardio = projectExerciseForSave(cardioEx, { measure: 'DistanceTime', distanceUnit: 'KM' }, 1, 'save');
	expect(savedCardio.sets[0]).toMatchObject({ reps: 0, load: 0, RIR: 0, skipped: true, setIndex: 0 });
	expect('timeSeconds' in savedCardio.sets[0]).toBe(false);
	expect('distanceMeters' in savedCardio.sets[0]).toBe(false);
	expect(savedCardio.sets[1]).toMatchObject({ timeSeconds: 1200, distanceMeters: 5000, setIndex: 1 });
	expect(typeof computePersonalRecords).toBe('function');
});

test('set-level vs session-level split, tie keeps first ticked set, and all 7 record types work', () => {
	const assistanceIds = new Set(['ws-assist']);
	const prior = makeWorkout('w0', new Date(Date.UTC(2026, 11, 1, 10, 0)), [
		{ exerciseId: 'e-str', name: 'Bench', sets: [makeSet(100, 5, 1)] },
		{
			exerciseId: 'e-rep',
			name: 'Pullup',
			sets: [makeSet(0, 10, 0)],
			exercise: { name: 'Pullup', repsOnly: true, assisted: false, distanceUnit: null }
		},
		{ exerciseId: 'e-lvl', name: 'Machine', weightUnit: 'LEVEL', sets: [makeSet(5, 10, 0)] },
		{
			exerciseId: 'e-ast',
			name: 'Assisted Dip',
			weightSetId: 'ws-assist',
			bodyweightFraction: 1,
			sets: [makeSet(-20, 10, 0)]
		},
		{
			exerciseId: 'e-run',
			name: 'Run',
			sets: [makeSet(0, 0, 0, { distanceMeters: 5000, timeSeconds: 1500 })],
			exercise: { name: 'Run', repsOnly: false, assisted: false, distanceUnit: 'MI' }
		},
		{
			exerciseId: 'e-plk',
			name: 'Plank',
			sets: [makeSet(0, 0, 0, { timeSeconds: 60 })],
			exercise: { name: 'Plank', repsOnly: false, assisted: false, distanceUnit: null }
		}
	]);

	const res = evaluateDraftRecordViews({
		clientId: 'd-all',
		startedAt: new Date(Date.UTC(2026, 11, 3, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [
				{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] },
				{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }
			]),
			makeDraftExercise('Pullup', [{ reps: 12, load: 0, RIR: 0, skipped: false, completed: true, miniSets: [] }]),
			makeDraftExercise('Machine', [{ reps: 12, load: 6, RIR: 0, skipped: false, completed: true, miniSets: [] }], {
				weightUnit: 'LEVEL'
			}),
			makeDraftExercise(
				'Assisted Dip',
				[{ reps: 12, load: -10, RIR: 0, skipped: false, completed: true, miniSets: [] }],
				{ weightSetId: 'ws-assist', bodyweightFraction: 1 }
			),
			makeDraftExercise('Run', [
				{ reps: 0, load: 0, RIR: 0, skipped: false, completed: true, distance: 2, timeSeconds: 1200, miniSets: [] },
				{ reps: 0, load: 0, RIR: 0, skipped: false, completed: true, distance: 4, timeSeconds: 1800, miniSets: [] }
			]),
			makeDraftExercise('Plank', [
				{ reps: 0, load: 0, RIR: 0, skipped: false, completed: true, timeSeconds: 90, miniSets: [] }
			])
		],
		measureOf: (name) =>
			name === 'Run'
				? { measure: 'DistanceTime', distanceUnit: 'MI' }
				: name === 'Plank'
					? { measure: 'Time', distanceUnit: null }
					: { measure: 'Reps', distanceUnit: null },
		resolvedByName: new Map([
			['Bench', makeResolved({ exerciseId: 'e-str', name: 'Bench' })],
			['Pullup', makeResolved({ exerciseId: 'e-rep', name: 'Pullup', repsOnly: true })],
			['Machine', makeResolved({ exerciseId: 'e-lvl', name: 'Machine' })],
			['Assisted Dip', makeResolved({ exerciseId: 'e-ast', name: 'Assisted Dip', bodyweightFraction: 1 })],
			['Run', makeResolved({ exerciseId: 'e-run', name: 'Run', measure: 'DistanceTime', distanceUnit: 'MI' })],
			['Plank', makeResolved({ exerciseId: 'e-plk', name: 'Plank', measure: 'Time' })]
		]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: assistanceIds,
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: new Date(Date.UTC(2026, 11, 3, 12, 0)),
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardUtcOffsetMinutes: 0,
		dashboardCutoffCovered: true
	});

	expect(
		res.liveByExerciseIndex
			.get(0)
			?.setMedalsByIndex.get(0)
			?.map((i) => i.type)
	).toEqual(['1rm', 'weight', 'setVolume']);
	expect(res.liveByExerciseIndex.get(0)?.setMedalsByIndex.get(1)).toBeUndefined();
	expect(res.liveByExerciseIndex.get(0)?.sessionMedals.map((i) => i.type)).toEqual(['sessionVolume', 'sessionReps']);

	for (const idx of [1, 2, 3]) {
		expect(res.liveByExerciseIndex.get(idx)?.setMedalsByIndex.size).toBe(0);
		expect(res.liveByExerciseIndex.get(idx)?.sessionMedals.map((i) => i.type)).toEqual(['sessionReps']);
	}
	expect(
		res.liveByExerciseIndex
			.get(4)
			?.setMedalsByIndex.get(1)
			?.map((i) => i.type)
	).toEqual(['distance']);
	expect(
		res.liveByExerciseIndex
			.get(5)
			?.setMedalsByIndex.get(0)
			?.map((i) => i.type)
	).toEqual(['duration']);
});

test('dashboard cache version is bumped to 2 and ignores version 1 entries', () => {
	expect(PERSONAL_RECORDS_CACHE_VERSION).toBe(2);
	const map = new Map<string, string>();
	const storage = {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v)
	};
	map.set(
		personalRecordsCacheKey('u1'),
		JSON.stringify({
			version: 1,
			homeWeightUnit: 'KG',
			rows: [
				{
					kind: 'exercise',
					exerciseKey: 'id:x',
					exerciseName: 'Bench',
					distanceUnit: 'KM',
					dayKey: '2026-12-02',
					achievedAt: new Date(2026, 11, 2).toISOString(),
					headline: 'PR Weight',
					items: [{ type: 'weight', valueKg: 105, prevValueKg: 100, prevAt: '', prevDayKey: '2026-12-01' }]
				}
			]
		})
	);
	expect(readPersonalRecordsCache(storage, 'u1', WINDOW.from, WINDOW.to, 'KG')).toBeNull();
});

test('midnight and DST transition (America/New_York spring-forward) match computePersonalRecords and Profile day keys', () => {
	// US DST spring-forward 2026: Sunday March 8 at 02:00 EST (07:00Z) -> 03:00 EDT.
	// 2026-03-07T04:00:00Z is still Friday 2026-03-06 23:00 EST in New York (Saturday in UTC).
	const nyDayKeyOf = dayKeyInTimeZone('America/New_York');
	const fridayLateEst = new Date('2026-03-07T04:00:00.000Z');
	const fridayEarlierEst = new Date('2026-03-06T20:00:00.000Z');
	const sundayAfterDst = new Date('2026-03-08T07:30:00.000Z'); // 2026-03-08 03:30 EDT

	expect(nyDayKeyOf(fridayEarlierEst)).toBe('2026-03-06');
	expect(nyDayKeyOf(fridayLateEst)).toBe('2026-03-06');
	expect(nyDayKeyOf(sundayAfterDst)).toBe('2026-03-08');

	// Local day starts in America/New_York for Mar 2..8, 2026 (EST = UTC-5 through Mar 7, EDT = UTC-4 on Mar 8)
	const nyDays = [
		{ key: '2026-03-02', start: new Date('2026-03-02T05:00:00.000Z') },
		{ key: '2026-03-03', start: new Date('2026-03-03T05:00:00.000Z') },
		{ key: '2026-03-04', start: new Date('2026-03-04T05:00:00.000Z') },
		{ key: '2026-03-05', start: new Date('2026-03-05T05:00:00.000Z') },
		{ key: '2026-03-06', start: new Date('2026-03-06T05:00:00.000Z') },
		{ key: '2026-03-07', start: new Date('2026-03-07T05:00:00.000Z') },
		{ key: '2026-03-08', start: new Date('2026-03-08T05:00:00.000Z') }
	];
	const dstWindow = {
		from: new Date('2026-03-02T05:00:00.000Z'),
		to: new Date('2026-03-08T15:00:00.000Z')
	};

	const w1 = makeWorkout('w1', fridayEarlierEst, [{ name: 'Bench', sets: [makeSet(100, 5, 1)] }]);
	const w2 = makeWorkout('w2', fridayLateEst, [{ name: 'Bench', sets: [makeSet(105, 5, 1)] }]);

	// In New York, w2 is STILL on the same first day (2026-03-06) as w1; w3 after DST is on 2026-03-08
	const preview = evaluateDraftRecordViews({
		clientId: 'draft-w3',
		startedAt: sundayAfterDst,
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [w1, w2],
		timeZone: 'America/New_York',
		serverNow: new Date('2026-03-08T15:00:00.000Z'),
		clientWorkoutSaved: false,
		dashboardWindow: dstWindow,
		dashboardDays: nyDays,
		dashboardUtcOffsetMinutes: 240,
		dashboardCutoffCovered: true
	});

	const saved = computePersonalRecords(
		[w1, w2, makeWorkout('draft-w3', sundayAfterDst, [{ name: 'Bench', sets: [makeSet(110, 5, 1)] }])],
		dstWindow,
		{ days: nyDays, utcOffsetMinutes: 240 }
	);
	const savedSunday = saved.rows.find((r) => r.kind === 'exercise' && r.dayKey === '2026-03-08');
	expect(savedSunday?.kind === 'exercise' && savedSunday.items.find((i) => i.type === 'weight')).toMatchObject({
		valueKg: 110,
		prevValueKg: 105,
		prevDayKey: '2026-03-06'
	});
	expect(preview.summaryEntries[0].items.find((i) => i.item.type === 'weight')).toMatchObject({
		onProfile: true,
		onDashboard: true,
		item: {
			valueKg: 110,
			prevValueKg: 105,
			prevDayKey: '2026-03-06'
		}
	});
});

test('single workout with two occurrences of the same exerciseId (merged KG + LEVEL) creates no fake first-ever PR', () => {
	const dayKeyOf = dayKeyInTimeZone('UTC');
	const w1 = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ exerciseId: 'merged-1', name: 'Row', weightUnit: 'KG', sets: [makeSet(50, 5, 1)] },
		{ exerciseId: 'merged-1', name: 'Row', weightUnit: 'LEVEL', sets: [makeSet(3, 8, 0)] }
	]);

	// Single saved workout: zero records (never 8 reps vs 5 reps)
	expect(walkExercisePersonalRecords([w1], WINDOW, { dayKeyOf })).toHaveLength(0);
	expect(computePersonalRecords([w1], WINDOW, { dayKeyOf }).rows).toHaveLength(0);

	// Second workout on the same day with 7 reps stays quiet against workout 1's max (8 reps)
	const w2Quiet = makeWorkout('w2-quiet', new Date(Date.UTC(2026, 11, 2, 14, 0)), [
		{ exerciseId: 'merged-1', name: 'Row', weightUnit: 'KG', sets: [makeSet(50, 7, 1)] }
	]);
	const quietRows = walkExercisePersonalRecords([w1, w2Quiet], WINDOW, { dayKeyOf });
	expect(quietRows.flatMap((r) => r.items).find((i) => i.type === 'sessionReps')).toBeUndefined();

	// Second workout on the same day with 10 reps earns sessionReps: 10 vs prevValue: 8
	const w2Win = makeWorkout('w2-win', new Date(Date.UTC(2026, 11, 2, 14, 0)), [
		{ exerciseId: 'merged-1', name: 'Row', weightUnit: 'KG', sets: [makeSet(50, 10, 1)] }
	]);
	const winRows = walkExercisePersonalRecords([w1, w2Win], WINDOW, { dayKeyOf });
	expect(winRows[0]?.items.find((i) => i.type === 'sessionReps')).toMatchObject({
		type: 'sessionReps',
		value: 10,
		prevValue: 8,
		prevDayKey: '2026-12-02'
	});

	// Duplicate occurrences in workout #2 on Day 1 (105 then 110 vs workout #1's 100) still attribute provenance to occurrence 1
	const d1W1 = makeWorkout('d1-w1', new Date(Date.UTC(2026, 11, 2, 9, 0)), [
		{ exerciseId: 'ex-dup', name: 'Press', sets: [makeSet(100, 5, 1)] }
	]);
	const d1W2 = makeWorkout('d1-w2', new Date(Date.UTC(2026, 11, 2, 12, 0)), [
		{ exerciseId: 'ex-dup', name: 'Press', sets: [makeSet(105, 5, 1)] },
		{ exerciseId: 'ex-dup', name: 'Press', sets: [makeSet(110, 5, 1)] }
	]);
	const dupRows = walkExercisePersonalRecords([d1W1, d1W2], WINDOW, { dayKeyOf });
	expect(dupRows[0]?.items.find((i) => i.type === 'weight')).toMatchObject({
		valueKg: 110,
		prevValueKg: 100
	});
	expect(dupRows[0]?.provenanceByType.weight).toEqual({
		workoutId: 'd1-w2',
		exerciseIndex: 1,
		setIndex: 0
	});
});

test('projectExerciseForSave rejects fractional and out-of-range INT4 reps/RIR in preview and save modes', () => {
	const base = (reps: number, RIR: number, miniSets: WorkoutExerciseInProgress['sets'][number]['miniSets'] = []) =>
		makeDraftExercise('Bench', [{ reps, load: 110, RIR, skipped: false, completed: true, miniSets }]);

	// Fractional reps, fractional RIR, and INT4 overflow are excluded from preview and throw on save
	for (const [label, ex, expectedMsg] of [
		['fractional reps', base(5.5, 1), /Bench, set 1: reps must be a whole number/],
		['fractional RIR', base(5, 1.5), /Bench, set 1: RIR must be a whole number/],
		['INT4 overflow reps', base(2_147_483_648, 1), /Bench, set 1: reps must be a whole number/],
		['INT4 overflow RIR', base(5, 2_147_483_648), /Bench, set 1: RIR must be a whole number/]
	] as const) {
		expect(projectExerciseForSave(ex, { measure: 'Reps', distanceUnit: null }, 0, 'preview').sets, label).toHaveLength(
			0
		);
		expect(() => projectExerciseForSave(ex, { measure: 'Reps', distanceUnit: null }, 0, 'save'), label).toThrow(
			expectedMsg
		);
	}

	// Invalid mini-set is excluded from preview while valid parent survives; save throws identifying mini-set
	const withBadMini = base(5, 1, [{ reps: 3.5, load: 80, RIR: 0, completed: true }]);
	const previewMini = projectExerciseForSave(withBadMini, { measure: 'Reps', distanceUnit: null }, 0, 'preview');
	expect(previewMini.sets).toHaveLength(1);
	expect(previewMini.sets[0].miniSets).toHaveLength(0);
	expect(() => projectExerciseForSave(withBadMini, { measure: 'Reps', distanceUnit: null }, 0, 'save')).toThrow(
		/Bench, set 1 mini-set 1: reps must be a whole number/
	);

	const withOverflowMiniRir = base(5, 1, [{ reps: 3, load: 80, RIR: 2_147_483_648, completed: true }]);
	expect(() => projectExerciseForSave(withOverflowMiniRir, { measure: 'Reps', distanceUnit: null }, 0, 'save')).toThrow(
		/Bench, set 1 mini-set 1: RIR must be a whole number/
	);
});

test('non-finite 1RM estimates return null and never award Infinity PRs', () => {
	expect(estimatedOneRepMax(100, 2_147_483_647, 0)).toBeNull();
	expect(estimatedOneRepMax(100, 50_000, 0)).toBeNull();

	const prior = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const res = evaluateDraftRecordViews({
		clientId: 'draft-int4max',
		startedAt: new Date(Date.UTC(2026, 11, 3, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [
				{ reps: 2_147_483_647, load: 100, RIR: 0, skipped: false, completed: true, miniSets: [] },
				{ reps: 2_147_483_647, load: 100, RIR: 0, skipped: false, completed: true, miniSets: [] }
			])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: WINDOW.to,
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardCutoffCovered: true
	});

	const allTypes = res.summaryEntries.flatMap((e) => e.items.map((i) => i.item));
	expect(allTypes.find((i) => i.type === '1rm')).toBeUndefined();
	for (const item of allTypes) {
		const fmt = formatPersonalRecordItem(item, 'KG', 'KM', true);
		expect(fmt.valueText).not.toContain('Infinity');
		expect(fmt.valueText).not.toContain('∞');
	}
});

test('mixed valid PR + invalid ticked draft set or mini-set suppresses all live and Finish record claims', () => {
	const prior = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const measureOf = () => ({ measure: 'Reps' as const, distanceUnit: null });

	const runEval = (sets: WorkoutExerciseInProgress['sets']) =>
		evaluateDraftRecordViews({
			clientId: 'draft-mixed',
			startedAt: new Date(Date.UTC(2026, 11, 3, 10, 0)),
			userBodyweightKg: 80,
			exercises: [makeDraftExercise('Bench', sets)],
			measureOf,
			resolvedByName: new Map([['Bench', makeResolved()]]),
			homeWeightUnit: 'KG',
			assistanceWeightSetIds: new Set(),
			profileInitialBests: new Map(),
			dashboardInitialBests: new Map(),
			recentWorkouts: [prior],
			timeZone: 'UTC',
			serverNow: WINDOW.to,
			clientWorkoutSaved: false,
			dashboardWindow: WINDOW,
			dashboardCutoffCovered: true
		});

	// Valid PR + invalid ticked normal set (INT4 overflow) -> 0 claims
	const badNormalSets: WorkoutExerciseInProgress['sets'] = [
		{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] },
		{ reps: 2_147_483_648, load: 100, RIR: 1, skipped: false, completed: true, miniSets: [] }
	];
	expect(hasInvalidTickedDraftSet([makeDraftExercise('Bench', badNormalSets)], measureOf)).toBe(true);
	const badNormalRes = runEval(badNormalSets);
	expect(badNormalRes.liveByExerciseIndex.size).toBe(0);
	expect(badNormalRes.summaryEntries).toHaveLength(0);
	expect(badNormalRes.totalMedalCount).toBe(0);

	// Valid PR + invalid ticked drop mini-set (fractional reps) -> 0 claims
	const badMiniSets: WorkoutExerciseInProgress['sets'] = [
		{
			reps: 5,
			load: 110,
			RIR: 1,
			skipped: false,
			completed: true,
			miniSets: [{ reps: 5.5, load: 80, RIR: 0, completed: true }]
		}
	];
	expect(hasInvalidTickedDraftSet([makeDraftExercise('Bench', badMiniSets)], measureOf)).toBe(true);
	const badMiniRes = runEval(badMiniSets);
	expect(badMiniRes.liveByExerciseIndex.size).toBe(0);
	expect(badMiniRes.summaryEntries).toHaveLength(0);
	expect(badMiniRes.totalMedalCount).toBe(0);

	// Valid PR + unticked empty set -> still awards PR normally
	const validWithUnticked: WorkoutExerciseInProgress['sets'] = [
		{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] },
		{ reps: undefined, load: undefined, RIR: undefined, skipped: false, completed: false, miniSets: [] }
	];
	expect(hasInvalidTickedDraftSet([makeDraftExercise('Bench', validWithUnticked)], measureOf)).toBe(false);
	const validRes = runEval(validWithUnticked);
	expect(validRes.liveByExerciseIndex.size).toBe(1);
	expect(validRes.totalMedalCount).toBeGreaterThan(0);
});

test('estimatedOneRepMax ceiling rejects 100 kg x 26,800 reps and unit-aware 10,000 kg / 22,046 lb / LEVEL bounds apply everywhere', () => {
	// Ordinary 100 kg load at ~26,800 reps previously gave finite estimate whose roundWeight/fromKg label printed Infinity
	expect(estimatedOneRepMax(100, 26_800, 0)).toBeNull();
	expect(estimatedOneRepMax(100, 5, 1)).not.toBeNull();
	expect(estimatedOneRepMax(10_000, 1, 0)).not.toBeNull();

	// Display & canonical bounds across KG, LB, LEVEL, and assisted negative loads
	expect(isValidDisplayLoad(10_000, 'KG')).toBe(true);
	expect(isValidDisplayLoad(10_000.1, 'KG')).toBe(false);
	expect(isValidDisplayLoad(-10_000, 'KG')).toBe(true);
	expect(isValidDisplayLoad(-10_001, 'KG')).toBe(false);
	expect(isValidDisplayLoad(22_046, 'LB')).toBe(true);
	expect(isValidDisplayLoad(22_047, 'LB')).toBe(false);
	expect(isValidDisplayLoad(10_000, 'LEVEL')).toBe(true);
	expect(isValidDisplayLoad(10_001, 'LEVEL')).toBe(false);
	expect(isValidCanonicalLoad(10_001, 'KG')).toBe(false);
	expect(isValidCanonicalLoad(10_001, 'LB')).toBe(false);
	expect(isValidCanonicalLoad(10_001, 'LEVEL')).toBe(false);

	// KG over-cap rejected in preview, save, and hasInvalidTickedDraftSet
	const kgOver = makeDraftExercise('Bench', [
		{ reps: 5, load: 10_001, RIR: 1, skipped: false, completed: true, miniSets: [] }
	]);
	expect(projectExerciseForSave(kgOver, { measure: 'Reps', distanceUnit: null }, 0, 'preview').sets).toHaveLength(0);
	expect(hasInvalidTickedDraftSet([kgOver], () => ({ measure: 'Reps', distanceUnit: null }))).toBe(true);
	expect(() => projectExerciseForSave(kgOver, { measure: 'Reps', distanceUnit: null }, 0, 'save')).toThrow(
		'Bench, set 1: load must be at most 10,000 kg'
	);

	// LB over-cap names 22,046 lb
	const lbOver = makeDraftExercise(
		'Squat',
		[{ reps: 5, load: 22_047, RIR: 1, skipped: false, completed: true, miniSets: [] }],
		{ weightUnit: 'LB' }
	);
	expect(projectExerciseForSave(lbOver, { measure: 'Reps', distanceUnit: null }, 0, 'preview').sets).toHaveLength(0);
	expect(hasInvalidTickedDraftSet([lbOver], () => ({ measure: 'Reps', distanceUnit: null }))).toBe(true);
	expect(() => projectExerciseForSave(lbOver, { measure: 'Reps', distanceUnit: null }, 0, 'save')).toThrow(
		'Squat, set 1: load must be at most 22,046 lb'
	);

	// Cardio LEVEL over-cap names level (not kg)
	const cardioLevelOver = makeDraftExercise(
		'Bike',
		[{ reps: 0, load: 10_001, RIR: 0, timeSeconds: 600, skipped: false, completed: true, miniSets: [] }],
		{ weightUnit: 'LEVEL' }
	);
	expect(
		projectExerciseForSave(cardioLevelOver, { measure: 'Time', distanceUnit: null }, 0, 'preview').sets
	).toHaveLength(0);
	expect(hasInvalidTickedDraftSet([cardioLevelOver], () => ({ measure: 'Time', distanceUnit: null }))).toBe(true);
	expect(() => projectExerciseForSave(cardioLevelOver, { measure: 'Time', distanceUnit: null }, 0, 'save')).toThrow(
		'Bike, set 1: level must be at most 10,000'
	);

	// Mini-set over-cap
	const badMiniLoad = makeDraftExercise('Press', [
		{
			reps: 5,
			load: 100,
			RIR: 1,
			skipped: false,
			completed: true,
			miniSets: [{ reps: 3, load: 10_001, RIR: 0, completed: true }]
		}
	]);
	expect(hasInvalidTickedDraftSet([badMiniLoad], () => ({ measure: 'Reps', distanceUnit: null }))).toBe(true);
	expect(() => projectExerciseForSave(badMiniLoad, { measure: 'Reps', distanceUnit: null }, 0, 'save')).toThrow(
		'Press, set 1 mini-set 1: load must be at most 10,000 kg'
	);

	// Inside-cap load (100 kg & 10,000 kg) with huge reps produces no Infinity/∞ label anywhere
	const prior = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const res = evaluateDraftRecordViews({
		clientId: 'draft-inside-cap-huge',
		startedAt: new Date(Date.UTC(2026, 11, 3, 10, 0)),
		userBodyweightKg: 80,
		exercises: [
			makeDraftExercise('Bench', [
				{ reps: 26_800, load: 100, RIR: 0, skipped: false, completed: true, miniSets: [] },
				{ reps: 2_147_483_647, load: 10_000, RIR: 0, skipped: false, completed: true, miniSets: [] }
			])
		],
		measureOf: () => ({ measure: 'Reps', distanceUnit: null }),
		resolvedByName: new Map([['Bench', makeResolved()]]),
		homeWeightUnit: 'LB',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: WINDOW.to,
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardCutoffCovered: true
	});
	const items = res.summaryEntries.flatMap((e) => e.items.map((i) => i.item));
	expect(items.find((i) => i.type === '1rm')).toBeUndefined();
	for (const item of items) {
		const fmt = formatPersonalRecordItem(item, 'LB', 'KM', true);
		expect(fmt.valueText).not.toContain('Infinity');
		expect(fmt.valueText).not.toContain('∞');
	}
});

test('unfinished drop/myo-rep mini-sets do not suppress medals on other exercises', () => {
	const prior = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ exerciseId: 'ex-bench', name: 'Bench', sets: [makeSet(100, 5, 1)] },
		{ exerciseId: 'ex-curl', name: 'Curl', sets: [makeSet(20, 10, 1)] }
	]);
	const measureOf = () => ({ measure: 'Reps' as const, distanceUnit: null });
	const bench = makeDraftExercise('Bench', [
		{ reps: 5, load: 110, RIR: 1, skipped: false, completed: true, miniSets: [] }
	]);
	const curlWithUnfinishedMini = makeDraftExercise('Curl', [
		{
			reps: 10,
			load: 20,
			RIR: 1,
			skipped: false,
			completed: true,
			miniSets: [{ reps: undefined, load: 15, RIR: undefined, completed: false }]
		}
	]);
	expect(hasInvalidTickedDraftSet([bench, curlWithUnfinishedMini], measureOf)).toBe(false);
	const res = evaluateDraftRecordViews({
		clientId: 'draft-unfinished-mini',
		startedAt: new Date(Date.UTC(2026, 11, 3, 10, 0)),
		userBodyweightKg: 80,
		exercises: [bench, curlWithUnfinishedMini],
		measureOf,
		resolvedByName: new Map([
			['Bench', makeResolved({ exerciseId: 'ex-bench', name: 'Bench' })],
			['Curl', makeResolved({ exerciseId: 'ex-curl', name: 'Curl' })]
		]),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set(),
		profileInitialBests: new Map(),
		dashboardInitialBests: new Map(),
		recentWorkouts: [prior],
		timeZone: 'UTC',
		serverNow: WINDOW.to,
		clientWorkoutSaved: false,
		dashboardWindow: WINDOW,
		dashboardCutoffCovered: true
	});
	expect(res.liveByExerciseIndex.has(0)).toBe(true);
	expect(res.totalMedalCount).toBeGreaterThan(0);

	// Already-ticked invalid mini-set still suppresses all claims
	const curlWithInvalidTickedMini = makeDraftExercise('Curl', [
		{
			reps: 10,
			load: 20,
			RIR: 1,
			skipped: false,
			completed: true,
			miniSets: [{ reps: 5.5, load: 15, RIR: 0, completed: true }]
		}
	]);
	expect(hasInvalidTickedDraftSet([bench, curlWithInvalidTickedMini], measureOf)).toBe(true);
});

test('1RM records ignore sets with reps + RIR > 30 while keeping estimatedOneRepMax and other record types unchanged', () => {
	// Warm-ups and training suggestions still get the underlying estimate
	expect(estimatedOneRepMax(60, 300, 0)).not.toBeNull();

	const prior = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(60, 5, 1)] }
	]);
	const dayKeyOf = dayKeyInTimeZone('UTC');

	// 60 kg x 300 reps (effective reps 300 > 30): no 1RM record, still awards setVolume/sessionVolume/sessionReps
	const highReps = makeWorkout('w2-high', new Date(Date.UTC(2026, 11, 3, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(60, 300, 0)] }
	]);
	const highTypes = walkExercisePersonalRecords([prior, highReps], WINDOW, { dayKeyOf }).flatMap((r) =>
		r.items.map((i) => i.type)
	);
	expect(highTypes).not.toContain('1rm');
	expect(highTypes).toContain('setVolume');
	expect(highTypes).toContain('sessionVolume');
	expect(highTypes).toContain('sessionReps');

	// Boundary: 28 reps + 3 RIR = 31 (> 30) -> no 1RM record
	const overBoundary = makeWorkout('w2-31', new Date(Date.UTC(2026, 11, 3, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(60, 28, 3)] }
	]);
	expect(
		walkExercisePersonalRecords([prior, overBoundary], WINDOW, { dayKeyOf }).flatMap((r) => r.items.map((i) => i.type))
	).not.toContain('1rm');

	// Boundary: 28 reps + 2 RIR = 30 (<= 30) -> still awards 1RM record
	const atBoundary = makeWorkout('w2-30', new Date(Date.UTC(2026, 11, 3, 10, 0)), [
		{ name: 'Bench', sets: [makeSet(60, 28, 2)] }
	]);
	expect(
		walkExercisePersonalRecords([prior, atBoundary], WINDOW, { dayKeyOf }).flatMap((r) => r.items.map((i) => i.type))
	).toContain('1rm');
});
