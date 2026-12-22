import { test, expect } from '@playwright/test';
import {
	buildExerciseLiveBaselines,
	computePersonalRecords,
	dayKeyInTimeZone,
	evaluateLiveExerciseRecords,
	type ExerciseLiveBaseline,
	type PersonalRecordWorkout
} from '../../src/lib/utils/personalRecords';
import {
	PERSONAL_RECORDS_CACHE_VERSION,
	readPersonalRecordsCache,
	personalRecordsCacheKey
} from '../../src/routes/dashboard/personalRecordsCache';
import { toLiveRecordExercise } from '../../src/lib/utils/liveWorkoutRecords';
import type { WorkoutExerciseInProgress } from '../../src/lib/utils/workoutUtils';

const WINDOW = {
	from: new Date(2026, 11, 1, 0, 0, 0),
	to: new Date(2026, 11, 8, 0, 0, 0)
};

function makeSet(load: number, reps: number, RIR = 0, extra: Record<string, unknown> = {}) {
	return { load, reps, RIR, skipped: false, miniSets: [], ...extra };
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
			distanceUnit: 'KM' | 'MI' | null;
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

test('first-day same-day improvements earn medals and merge 100 -> 105 -> 110 into 110 prev 100', () => {
	const d1W1 = makeWorkout('w1', new Date(2026, 11, 2, 8, 0), [{ name: 'Bench', sets: [makeSet(100, 5, 1)] }]);
	const single = computePersonalRecords([d1W1], WINDOW);
	expect(single.rows).toHaveLength(0);

	const d1W2 = makeWorkout('w2', new Date(2026, 11, 2, 13, 0), [{ name: 'Bench', sets: [makeSet(105, 5, 1)] }]);
	const two = computePersonalRecords([d1W1, d1W2], WINDOW);
	expect(two.rows).toHaveLength(1);
	const twoRow = two.rows[0];
	if (twoRow.kind !== 'exercise') throw new Error('expected exercise row');
	const twoWeight = twoRow.items.find((i) => i.type === 'weight')!;
	expect(twoWeight).toMatchObject({
		type: 'weight',
		valueKg: 105,
		prevValueKg: 100,
		prevAt: d1W1.startedAt instanceof Date ? d1W1.startedAt.toISOString() : d1W1.startedAt,
		prevDayKey: '2026-12-02'
	});

	const d1W3 = makeWorkout('w3', new Date(2026, 11, 2, 18, 0), [{ name: 'Bench', sets: [makeSet(110, 5, 1)] }]);
	const three = computePersonalRecords([d1W1, d1W2, d1W3], WINDOW);
	expect(three.rows).toHaveLength(1);
	const threeRow = three.rows[0];
	if (threeRow.kind !== 'exercise') throw new Error('expected exercise row');
	const threeWeight = threeRow.items.find((i) => i.type === 'weight')!;
	expect(threeWeight).toMatchObject({
		type: 'weight',
		valueKg: 110,
		prevValueKg: 100,
		prevDayKey: '2026-12-02'
	});

	// Live workout #3 against baseline from W1 + W2 produces the exact same 110 prev 100
	const dayKeyOf = dayKeyInTimeZone('UTC');
	const w1Utc = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 8, 0)), [
		{ name: 'Bench', sets: [makeSet(100, 5, 1)] }
	]);
	const w2Utc = makeWorkout('w2', new Date(Date.UTC(2026, 11, 2, 13, 0)), [
		{ name: 'Bench', sets: [makeSet(105, 5, 1)] }
	]);
	const baselines = buildExerciseLiveBaselines({
		historyWorkouts: [w1Utc, w2Utc],
		workoutDayKey: '2026-12-02',
		cutoff: new Date(Date.UTC(2026, 11, 2, 18, 0)),
		dayKeyOf,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set()
	});
	const b = baselines.get('id:ex-1')!;
	const live = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: 'ex-1',
			name: 'Bench',
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [makeSet(110, 5, 1, { uiSetIndex: 0 })],
			exercise: { name: 'Bench', repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline: {
			exerciseId: 'ex-1',
			bodyweightFraction: null,
			repsOnly: false,
			assisted: false,
			measure: 'Reps',
			distanceUnit: 'KM',
			...b
		},
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set()
	});
	expect(live.allItems.find((i) => i.type === 'weight')).toMatchObject({
		type: 'weight',
		valueKg: 110,
		prevValueKg: 100,
		prevDayKey: '2026-12-02'
	});
});

test('same-day live comparison: yesterday 100, earlier today 110 keeps 105/110/110.004 quiet and alerts on 115', () => {
	const dayKeyOf = dayKeyInTimeZone('UTC');
	const yesterday = makeWorkout('w0', new Date(Date.UTC(2026, 11, 1, 10, 0)), [
		{ name: 'Squat', sets: [makeSet(100, 5, 1)] }
	]);
	const earlierToday = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 8, 0)), [
		{ name: 'Squat', sets: [makeSet(110, 5, 1)] }
	]);
	const b = buildExerciseLiveBaselines({
		historyWorkouts: [yesterday, earlierToday],
		workoutDayKey: '2026-12-02',
		cutoff: new Date(Date.UTC(2026, 11, 2, 18, 0)),
		dayKeyOf,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set()
	}).get('id:ex-1')!;
	const baseline: ExerciseLiveBaseline = {
		exerciseId: 'ex-1',
		bodyweightFraction: null,
		repsOnly: false,
		assisted: false,
		measure: 'Reps',
		distanceUnit: 'KM',
		...b
	};

	const evalLoad = (load: number) =>
		evaluateLiveExerciseRecords({
			exercise: {
				exerciseId: 'ex-1',
				name: 'Squat',
				weightUnit: 'KG',
				bodyweightFraction: null,
				sets: [makeSet(load, 5, 1, { uiSetIndex: 0 })],
				exercise: { name: 'Squat', repsOnly: false, assisted: false, distanceUnit: null }
			},
			userBodyweightKg: 80,
			baseline,
			homeWeightUnit: 'KG',
			assistanceWeightSetIds: new Set()
		});

	expect(evalLoad(105).allItems).toEqual([]);
	expect(evalLoad(110).allItems).toEqual([]);
	// 110.004 rounds to 110 kg, same as earlier today's displayed winner -> stays quiet
	expect(evalLoad(110.004).allItems.find((i) => i.type === 'weight')).toBeUndefined();
	// 115 visibly beats earlier today's 110 and reports yesterday's 100 as prev
	const win = evalLoad(115).allItems.find((i) => i.type === 'weight');
	expect(win).toMatchObject({ type: 'weight', valueKg: 115, prevValueKg: 100, prevDayKey: '2026-12-01' });
});

test('hidden below-rounding gains advance raw baseline without earning a medal', () => {
	// Across Day 1 first-day workouts: 100.000 -> 100.0004 (5×=500.002, hidden across all metrics) -> tie -> 100.006 (visible)
	const dayKeyOf = dayKeyInTimeZone('UTC');
	const w1 = makeWorkout('w1', new Date(Date.UTC(2026, 11, 2, 8, 0)), [{ name: 'Press', sets: [makeSet(100, 5, 0)] }]);
	const w2 = makeWorkout('w2', new Date(Date.UTC(2026, 11, 2, 10, 0)), [
		{ name: 'Press', sets: [makeSet(100.0004, 5, 0)] }
	]);

	const resHidden = computePersonalRecords(
		[w1, w2],
		{
			from: new Date(Date.UTC(2026, 11, 1)),
			to: new Date(Date.UTC(2026, 11, 5))
		},
		{ dayKeyOf }
	);
	expect(resHidden.rows).toHaveLength(0);

	const b = buildExerciseLiveBaselines({
		historyWorkouts: [w1, w2],
		workoutDayKey: '2026-12-02',
		cutoff: new Date(Date.UTC(2026, 11, 2, 14, 0)),
		dayKeyOf,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set()
	}).get('id:ex-1')!;
	// Raw first-day baseline advanced to 100.0004 because no visible medal had been earned
	expect(b.firstDayBests.weight?.value).toBe(100.0004);
	expect(b.throughTodayBests.weight?.value).toBe(100.0004);

	const baseline: ExerciseLiveBaseline = {
		exerciseId: 'ex-1',
		bodyweightFraction: null,
		repsOnly: false,
		assisted: false,
		measure: 'Reps',
		distanceUnit: 'KM',
		...b
	};

	const tie = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: 'ex-1',
			name: 'Press',
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [makeSet(100.0004, 5, 0, { uiSetIndex: 0 })],
			exercise: { name: 'Press', repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set()
	});
	expect(tie.allItems.find((i) => i.type === 'weight')).toBeUndefined();

	const visible = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: 'ex-1',
			name: 'Press',
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [makeSet(100.006, 5, 0, { uiSetIndex: 0 })],
			exercise: { name: 'Press', repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: new Set()
	});
	expect(visible.allItems.find((i) => i.type === 'weight')).toMatchObject({
		type: 'weight',
		valueKg: 100.006,
		prevValueKg: 100.0004
	});
});

test('set-level vs session-level split, tie keeps first ticked set, and all 7 record types work', () => {
	const dayKeyOf = dayKeyInTimeZone('UTC');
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

	const baselines = buildExerciseLiveBaselines({
		historyWorkouts: [prior],
		workoutDayKey: '2026-12-03',
		cutoff: new Date(Date.UTC(2026, 11, 3, 12, 0)),
		dayKeyOf,
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: assistanceIds
	});

	const getBase = (id: string, extra: Partial<ExerciseLiveBaseline> = {}): ExerciseLiveBaseline => ({
		exerciseId: id,
		bodyweightFraction: null,
		repsOnly: false,
		assisted: false,
		measure: 'Reps',
		distanceUnit: 'KM',
		...baselines.get(`id:${id}`)!,
		...extra
	});

	// Strength: two identical winning sets -> FIRST ticked set (uiSetIndex 0) wins all set-level medals
	const str = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: 'e-str',
			name: 'Bench',
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [makeSet(110, 5, 1, { uiSetIndex: 0 }), makeSet(110, 5, 1, { uiSetIndex: 1 })],
			exercise: { name: 'Bench', repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline: getBase('e-str'),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: assistanceIds
	});
	expect(str.setMedalsByIndex.get(0)?.map((i) => i.type)).toEqual(['1rm', 'weight', 'setVolume']);
	expect(str.setMedalsByIndex.get(1)).toBeUndefined();
	expect(str.sessionMedals.map((i) => i.type)).toEqual(['sessionVolume', 'sessionReps']);

	// Reps-only, LEVEL, assisted -> sessionReps ONLY (on card header, zero set-level medals)
	for (const [id, name, unit, weightSetId, load, repsOnly] of [
		['e-rep', 'Pullup', 'KG', null, 0, true],
		['e-lvl', 'Machine', 'LEVEL', null, 6, false],
		['e-ast', 'Assisted Dip', 'KG', 'ws-assist', -10, false]
	] as const) {
		const res = evaluateLiveExerciseRecords({
			exercise: {
				exerciseId: id,
				name,
				weightUnit: unit,
				bodyweightFraction: id === 'e-ast' ? 1 : null,
				weightSetId,
				sets: [makeSet(load, 12, 0, { uiSetIndex: 0 })],
				exercise: { name, repsOnly, assisted: false, distanceUnit: null }
			},
			userBodyweightKg: 80,
			baseline: getBase(id, { repsOnly, bodyweightFraction: id === 'e-ast' ? 1 : null }),
			homeWeightUnit: 'KG',
			assistanceWeightSetIds: assistanceIds
		});
		expect(res.setMedalsByIndex.size, name).toBe(0);
		expect(
			res.sessionMedals.map((i) => i.type),
			name
		).toEqual(['sessionReps']);
	}

	// DistanceTime -> distance only (second interval wins)
	const run = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: 'e-run',
			name: 'Run',
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [
				makeSet(0, 0, 0, { uiSetIndex: 0, distanceMeters: 4000, timeSeconds: 1200 }),
				makeSet(0, 0, 0, { uiSetIndex: 1, distanceMeters: 6000, timeSeconds: 1800 })
			],
			exercise: { name: 'Run', repsOnly: false, assisted: false, distanceUnit: 'MI' }
		},
		userBodyweightKg: 80,
		baseline: getBase('e-run', { measure: 'DistanceTime', distanceUnit: 'MI' }),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: assistanceIds
	});
	expect(run.setMedalsByIndex.get(1)?.map((i) => i.type)).toEqual(['distance']);
	expect(run.sessionMedals).toEqual([]);

	// Time -> duration only
	const plank = evaluateLiveExerciseRecords({
		exercise: {
			exerciseId: 'e-plk',
			name: 'Plank',
			weightUnit: 'KG',
			bodyweightFraction: null,
			sets: [makeSet(0, 0, 0, { uiSetIndex: 0, timeSeconds: 90 })],
			exercise: { name: 'Plank', repsOnly: false, assisted: false, distanceUnit: null }
		},
		userBodyweightKg: 80,
		baseline: getBase('e-plk', { measure: 'Time' }),
		homeWeightUnit: 'KG',
		assistanceWeightSetIds: assistanceIds
	});
	expect(plank.setMedalsByIndex.get(0)?.map((i) => i.type)).toEqual(['duration']);
	expect(plank.sessionMedals).toEqual([]);
});

test('toLiveRecordExercise excludes unticked sets, skipped sets, and unticked mini-sets while preserving uiSetIndex', () => {
	const ex: WorkoutExerciseInProgress = {
		name: 'Curl',
		targetMuscleGroup: 'Biceps',
		customMuscleGroup: null,
		bodyweightFraction: null,
		weightUnit: 'LB',
		weightSetId: null,
		setType: 'Drop',
		repRangeStart: 8,
		repRangeEnd: 12,
		changeType: null,
		changeAmount: null,
		note: null,
		sets: [
			{
				reps: 10,
				load: 100,
				RIR: 1,
				skipped: true,
				completed: true,
				miniSets: []
			},
			{
				reps: 10,
				load: 45,
				RIR: 1,
				skipped: false,
				completed: true,
				miniSets: [
					{ reps: 5, load: 25, RIR: 0, completed: true },
					{ reps: 10, load: 25, RIR: 0, completed: false } // must be ignored!
				]
			},
			{
				reps: 10,
				load: 200,
				RIR: 0,
				skipped: false,
				completed: false, // must be ignored!
				miniSets: []
			}
		]
	};
	const baseline: ExerciseLiveBaseline = {
		exerciseId: 'curl-1',
		bodyweightFraction: null,
		repsOnly: false,
		assisted: false,
		measure: 'Reps',
		distanceUnit: 'KM',
		preDayBests: {},
		firstDayBests: {},
		throughTodayBests: {},
		savedTodayMedals: {}
	};
	const canonical = toLiveRecordExercise(ex, baseline)!;
	expect(canonical.sets).toHaveLength(1);
	expect(canonical.sets[0].uiSetIndex).toBe(1);
	expect(canonical.sets[0].miniSets).toHaveLength(1);
	expect(canonical.sets[0].load).toBeCloseTo(45 * 0.45359237, 5);
	expect(canonical.sets[0].miniSets[0].load).toBeCloseTo(25 * 0.45359237, 5);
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
