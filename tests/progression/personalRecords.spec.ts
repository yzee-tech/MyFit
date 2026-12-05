import { test, expect } from '@playwright/test';
import {
	computePersonalRecords,
	personalRecordsWindow,
	formatPrevDate,
	workoutMilestoneThresholdsCrossed,
	volumeMilestoneThresholdsCrossed,
	repsMilestoneThresholdsCrossed,
	type PersonalRecordWorkout
} from '../../src/lib/utils/personalRecords';
import { estimatedOneRepMax } from '../../src/lib/utils/oneRepMax';
import { KG_PER_LB } from '../../src/lib/utils/weightUnits';

type SetInput = {
	reps: number;
	load: number;
	RIR?: number;
	skipped?: boolean;
	timeSeconds?: number | null;
	distanceMeters?: number | null;
	miniSets?: { reps: number; load: number; RIR?: number }[];
};

type ExerciseInput = {
	exerciseId?: string | null;
	name: string;
	weightUnit?: 'KG' | 'LB' | 'LEVEL';
	bodyweightFraction?: number | null;
	weightSetId?: string | null;
	sets: SetInput[];
	exercise?: {
		name?: string;
		repsOnly?: boolean;
		assisted?: boolean;
		distanceUnit?: 'KM' | 'MI' | 'M' | 'FT' | null;
	} | null;
};

const set = (load: number, reps: number, RIR = 0, skipped = false): SetInput => ({
	load,
	reps,
	RIR,
	skipped,
	miniSets: []
});

const workout = (
	id: string,
	startedAt: string | Date,
	exercises: ExerciseInput[],
	opts: { userBodyweight?: number } = {}
): PersonalRecordWorkout => ({
	id,
	startedAt: typeof startedAt === 'string' ? new Date(startedAt) : startedAt,
	userBodyweight: opts.userBodyweight ?? 80,
	workoutExercises: exercises.map((ex) => ({
		exerciseId: ex.exerciseId === undefined ? `id:${ex.name}` : ex.exerciseId,
		name: ex.name,
		weightUnit: ex.weightUnit ?? 'KG',
		bodyweightFraction: ex.bodyweightFraction ?? null,
		weightSetId: ex.weightSetId ?? null,
		sets: ex.sets.map((s) => ({
			reps: s.reps,
			load: s.load,
			RIR: s.RIR ?? 0,
			skipped: s.skipped ?? false,
			timeSeconds: s.timeSeconds ?? null,
			distanceMeters: s.distanceMeters ?? null,
			miniSets: (s.miniSets ?? []).map((m) => ({ reps: m.reps, load: m.load, RIR: m.RIR ?? 0 }))
		})),
		exercise: ex.exercise
			? {
					name: ex.exercise.name ?? ex.name,
					repsOnly: ex.exercise.repsOnly ?? false,
					assisted: ex.exercise.assisted ?? false,
					distanceUnit: ex.exercise.distanceUnit ?? null
				}
			: null
	}))
});

const WINDOW = {
	from: new Date(2026, 10, 29, 0, 0, 0), // Sun Nov 29 00:00 local
	to: new Date(2026, 11, 5, 14, 0, 0) // Sat Dec 5 14:00 local
};

test('personalRecordsWindow: today and the 6 local calendar days before it, from local midnight to now', () => {
	const now = new Date(2026, 11, 5, 14, 30, 0);
	const win = personalRecordsWindow(now);
	expect(win.from).toEqual(new Date(2026, 10, 29, 0, 0, 0));
	expect(win.to).toEqual(now);
});

test('first time logging an exercise is never a PR (needs an earlier workout to beat)', () => {
	const workouts = [workout('w1', new Date(2026, 11, 1, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 1)] }])];
	const res = computePersonalRecords(workouts, WINDOW);
	expect(res.totalRecords).toBe(0);
	expect(res.rows).toEqual([]);
});

test('ties do not count, and workouts at or outside window boundaries behave strictly on [from, to)', () => {
	const baseline = workout('w0', new Date(2026, 10, 10, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 1)] }]);
	// Exact tie inside window: 0 records
	const tie = workout('w1', new Date(2026, 11, 1, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 1)] }]);
	expect(computePersonalRecords([baseline, tie], WINDOW).totalRecords).toBe(0);

	// 1 ms before `from`: treated as prior history, not a window record
	const justBefore = workout('wBefore', new Date(WINDOW.from.getTime() - 1), [
		{ name: 'Squat', sets: [set(110, 5, 1)] }
	]);
	expect(computePersonalRecords([baseline, justBefore], WINDOW).totalRecords).toBe(0);

	// Exactly at `from`: counts inside window
	const atFrom = workout('wAtFrom', new Date(WINDOW.from.getTime()), [{ name: 'Squat', sets: [set(110, 5, 1)] }]);
	expect(computePersonalRecords([baseline, atFrom], WINDOW).rows.length).toBe(1);

	// Exactly at `to` (exclusive): ignored
	const atTo = workout('wAtTo', new Date(WINDOW.to.getTime()), [{ name: 'Squat', sets: [set(120, 5, 1)] }]);
	expect(computePersonalRecords([baseline, atTo], WINDOW).totalRecords).toBe(0);
});

test('strength record types 1-5: 1RM, Weight, Set Volume, Session Volume (with miniSets), Session Reps', () => {
	// Prior workout sets baselines so each subsequent workout isolates specific PRs
	const prior = workout('w0', new Date(2026, 9, 12, 10, 0), [
		{
			name: 'Bench',
			sets: [
				set(100, 1, 0), // 1RM = 100, Weight = 100, set vol = 100
				set(60, 10, 0), // set vol = 600
				set(50, 10, 0) // session vol = 1200, session reps = 21
			]
		}
	]);

	// Day 1 (Nov 30): 80 kg × 8 @ RIR 2 -> 1RM = 80 * e^(0.0262 * 9) ≈ 101.27 (> 100)
	// Weight = 80 (not > 100), Set Vol = 640 (> 600), Session Vol = 640 (not > 1200), Session Reps = 8 (not > 21)
	const day1 = workout('w1', new Date(2026, 10, 30, 10, 0), [{ name: 'Bench', sets: [set(80, 8, 2)] }]);

	// Day 2 (Dec 2): 105 kg × 1 @ RIR 0 -> 1RM = 105 (> 101.27), Weight = 105 (> 100), Set Vol = 105
	// Plus drop set 50 kg × 12 + miniSet 40 kg × 12 -> set vol = 600 + 480 = 1080 (> 640!),
	// Session Vol = 105 + 1080 = 1185? Let's add another set 50 × 5 = 250 -> Session Vol = 1435 (> 1200),
	// Session Reps = 1 + 12 + 12 + 5 = 30 (> 21).
	// Also test that miniSet load (e.g. 200 kg × 1 in miniSet) does NOT count for PR 1RM or PR Weight,
	// while miniSet volume and reps DO count for Set Volume, Session Volume, and Session Reps!
	const day2 = workout('w2', new Date(2026, 11, 2, 10, 0), [
		{
			name: 'Bench',
			sets: [set(105, 1, 0), { load: 50, reps: 12, RIR: 0, miniSets: [{ load: 40, reps: 12, RIR: 0 }] }, set(50, 5, 0)]
		}
	]);

	const res = computePersonalRecords([prior, day1, day2], WINDOW);
	// Sorted newest day first: Dec 2 row (all 5 types combined!), then Nov 30 row (1RM + Set Volume combined)
	expect(res.rows.length).toBe(2);
	expect(res.totalRecords).toBe(7);

	const dec2 = res.rows[0];
	expect(dec2.kind).toBe('exercise');
	if (dec2.kind !== 'exercise') throw new Error('expected exercise row');
	expect(dec2.exerciseName).toBe('Bench');
	expect(dec2.headline).toBe('PR 1RM · Weight · Set Volume · Session Volume · Session Reps');
	expect(dec2.items.map((it) => it.type)).toEqual(['1rm', 'weight', 'setVolume', 'sessionVolume', 'sessionReps']);
	const [it1rm, itWeight, itSetVol, itSessVol, itSessReps] = dec2.items;
	if (
		it1rm.type !== '1rm' ||
		itWeight.type !== 'weight' ||
		itSetVol.type !== 'setVolume' ||
		itSessVol.type !== 'sessionVolume' ||
		itSessReps.type !== 'sessionReps'
	) {
		throw new Error('unexpected item types');
	}
	// Dec 2 1RM beats Nov 30's running best (~101.27 kg)
	expect(it1rm.valueKg).toBeCloseTo(105, 2);
	expect(it1rm.prevValueKg).toBeCloseTo(estimatedOneRepMax(80, 8, 2)!, 2);
	// Dec 2 Weight beats Oct 12's 100 kg
	expect(itWeight.valueKg).toBe(105);
	expect(itWeight.prevValueKg).toBe(100);
	// Dec 2 Set Volume includes miniSet (600 + 480 = 1080), beating Nov 30's 640
	expect(itSetVol.valueKg).toBe(1080);
	expect(itSetVol.prevValueKg).toBe(640);
	// Dec 2 Session Volume = 105 + 1080 + 250 = 1435, beating Oct 12's 1200
	expect(itSessVol.valueKg).toBe(1435);
	expect(itSessVol.prevValueKg).toBe(1200);
	// Dec 2 Session Reps = 30, beating Oct 12's 21
	expect(itSessReps.value).toBe(30);
	expect(itSessReps.prevValue).toBe(21);

	const nov30 = res.rows[1];
	if (nov30.kind !== 'exercise') throw new Error('expected exercise row');
	expect(nov30.headline).toBe('PR 1RM · Set Volume');
});

test('mini-sets do NOT count for PR 1RM or PR Weight', () => {
	const prior = workout('w0', new Date(2026, 9, 12, 10, 0), [{ name: 'Curl', sets: [set(20, 8, 0)] }]);
	const win = workout('w1', new Date(2026, 11, 1, 10, 0), [
		{
			name: 'Curl',
			sets: [{ load: 15, reps: 5, RIR: 0, miniSets: [{ load: 40, reps: 10, RIR: 0 }] }]
		}
	]);
	const res = computePersonalRecords([prior, win], WINDOW);
	expect(res.rows.length).toBe(1);
	if (res.rows[0].kind !== 'exercise') throw new Error('expected exercise row');
	// Only Set Volume / Session Volume / Session Reps from miniSet, NOT 1RM or Weight
	expect(res.rows[0].items.map((i) => i.type)).toEqual(['setVolume', 'sessionVolume', 'sessionReps']);
});

test('running best: same exercise can PR twice in one week, and two workouts on the same day merge correctly', () => {
	const prior = workout('w0', new Date(2026, 9, 12, 10, 0), [{ name: 'Squat', sets: [set(95, 5, 0)] }]);
	// Tue Dec 1 morning: 100 × 5; Tue Dec 1 evening: 102.5 × 5 -> merged into one row, best = 102.5, prev = 95 (Oct 12)
	const tueAm = workout('w1', new Date(2026, 11, 1, 8, 0), [{ name: 'Squat', sets: [set(100, 5, 0)] }]);
	const tuePm = workout('w2', new Date(2026, 11, 1, 18, 0), [{ name: 'Squat', sets: [set(102.5, 5, 0)] }]);
	// Thu Dec 3: 105 × 5 -> separate row, prev = 102.5 (Dec 1)
	const thu = workout('w3', new Date(2026, 11, 3, 10, 0), [{ name: 'Squat', sets: [set(105, 5, 0)] }]);

	const res = computePersonalRecords([prior, tueAm, tuePm, thu], WINDOW);
	const squatRows = res.rows.filter((r) => r.kind === 'exercise' && r.exerciseName === 'Squat');
	expect(squatRows.length).toBe(2);

	const thuRow = squatRows[0];
	const tueRow = squatRows[1];
	if (thuRow.kind !== 'exercise' || tueRow.kind !== 'exercise') throw new Error('expected exercise rows');

	const tueWeight = tueRow.items.find((i) => i.type === 'weight')!;
	expect(tueWeight.valueKg).toBe(102.5);
	expect(tueWeight.prevValueKg).toBe(95);
	expect(tueWeight.prevDayKey).toBe('2026-10-12');

	const thuWeight = thuRow.items.find((i) => i.type === 'weight')!;
	expect(thuWeight.valueKg).toBe(105);
	expect(thuWeight.prevValueKg).toBe(102.5);
	expect(thuWeight.prevDayKey).toBe('2026-12-01');
});

test('bodyweight share is included in 1RM, Set Volume and Session Volume; PR Weight still checks added load > 0', () => {
	// Pull-ups with bodyweightFraction = 0.8, 0 kg added weight on 80 kg user -> effective load 64 kg
	const prior = workout(
		'w0',
		new Date(2026, 9, 10, 10, 0),
		[{ name: 'Pull-ups', bodyweightFraction: 0.8, sets: [set(0, 8, 0)] }],
		{ userBodyweight: 80 }
	);
	const win = workout(
		'w1',
		new Date(2026, 11, 2, 10, 0),
		[{ name: 'Pull-ups', bodyweightFraction: 0.8, sets: [set(0, 10, 0)] }],
		{ userBodyweight: 80 }
	);
	const res = computePersonalRecords([prior, win], WINDOW);
	expect(res.rows.length).toBe(1);
	if (res.rows[0].kind !== 'exercise') throw new Error('expected exercise row');
	// 0 kg added load -> no PR Weight, but 1RM, Set Volume, Session Volume, and Session Reps all fire!
	expect(res.rows[0].items.map((i) => i.type)).toEqual(['1rm', 'setVolume', 'sessionVolume', 'sessionReps']);
	const setVolItem = res.rows[0].items[1];
	if (setVolItem.type !== 'setVolume') throw new Error('expected setVolume');
	expect(setVolItem.valueKg).toBeCloseTo(640, 5);
});

test('reps-only, machine-level, and assisted exercises only score PR Session Reps', () => {
	const prior = workout('w0', new Date(2026, 9, 10, 10, 0), [
		{ name: 'Sit-ups', bodyweightFraction: 0.5, sets: [set(10, 15, 0)], exercise: { repsOnly: true } },
		{ name: 'Cable row', weightUnit: 'LEVEL', sets: [set(8, 12, 0)] },
		{ name: 'Assisted dip', bodyweightFraction: 1, sets: [set(-20, 10, 0)], exercise: { assisted: true } },
		{ name: 'Band pull-up', bodyweightFraction: 1, weightSetId: 'assist-ws', sets: [set(-15, 8, 0)] }
	]);
	const win = workout('w1', new Date(2026, 11, 2, 10, 0), [
		{ name: 'Sit-ups', bodyweightFraction: 0.5, sets: [set(15, 20, 0)], exercise: { repsOnly: true } },
		{ name: 'Cable row', weightUnit: 'LEVEL', sets: [set(10, 15, 0)] },
		{ name: 'Assisted dip', bodyweightFraction: 1, sets: [set(-10, 14, 0)], exercise: { assisted: true } },
		{ name: 'Band pull-up', bodyweightFraction: 1, weightSetId: 'assist-ws', sets: [set(-10, 12, 0)] }
	]);
	const res = computePersonalRecords([prior, win], WINDOW, {
		assistanceWeightSetIds: new Set(['assist-ws'])
	});
	expect(res.rows.length).toBe(4);
	for (const row of res.rows) {
		expect(row.kind).toBe('exercise');
		if (row.kind === 'exercise') {
			expect(row.items.map((i) => i.type)).toEqual(['sessionReps']);
			expect(row.headline).toBe('PR Session Reps');
		}
	}
});

test('cardio: DistanceTime fires PR Distance only (never Duration); Time fires PR Duration only', () => {
	const prior = workout('w0', new Date(2026, 9, 5, 10, 0), [
		{
			name: 'Running',
			sets: [{ load: 0, reps: 0, distanceMeters: 5000, timeSeconds: 1500 }],
			exercise: { distanceUnit: 'KM' }
		},
		{
			name: 'Plank',
			sets: [{ load: 0, reps: 0, timeSeconds: 90 }]
		}
	]);
	const win = workout('w1', new Date(2026, 11, 2, 10, 0), [
		{
			name: 'Running',
			// Beats both distance AND duration, but must ONLY fire PR Distance
			sets: [
				{ load: 0, reps: 0, distanceMeters: 8200, timeSeconds: 2600 },
				{ load: 0, reps: 0, distanceMeters: 3000, timeSeconds: 900 }
			],
			exercise: { distanceUnit: 'KM' }
		},
		{
			name: 'Plank',
			sets: [
				{ load: 0, reps: 0, timeSeconds: 125 },
				{ load: 0, reps: 0, timeSeconds: 60 }
			]
		}
	]);
	const res = computePersonalRecords([prior, win], WINDOW);
	const runRow = res.rows.find((r) => r.kind === 'exercise' && r.exerciseName === 'Running');
	const plankRow = res.rows.find((r) => r.kind === 'exercise' && r.exerciseName === 'Plank');
	expect(runRow?.kind).toBe('exercise');
	expect(plankRow?.kind).toBe('exercise');
	if (runRow?.kind === 'exercise' && plankRow?.kind === 'exercise') {
		expect(runRow.headline).toBe('PR Distance');
		expect(runRow.items.map((i) => i.type)).toEqual(['distance']);
		const distItem = runRow.items[0];
		if (distItem.type !== 'distance') throw new Error('expected distance');
		expect(distItem.valueMeters).toBe(8200);
		expect(distItem.prevValueMeters).toBe(5000);
		expect(runRow.distanceUnit).toBe('KM');

		expect(plankRow.headline).toBe('PR Duration');
		expect(plankRow.items.map((i) => i.type)).toEqual(['duration']);
		const durItem = plankRow.items[0];
		if (durItem.type !== 'duration') throw new Error('expected duration');
		expect(durItem.valueSeconds).toBe(125);
		expect(durItem.prevValueSeconds).toBe(90);
	}
});

test('skipped sets are ignored everywhere', () => {
	const prior = workout('w0', new Date(2026, 9, 5, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 0)] }]);
	const win = workout('w1', new Date(2026, 11, 2, 10, 0), [
		{ name: 'Squat', sets: [set(200, 10, 0, true), set(90, 5, 0, false)] }
	]);
	expect(computePersonalRecords([prior, win], WINDOW).totalRecords).toBe(0);
});

test('exercise rename: grouped by exerciseId (falling back to name for legacy rows) and displays latest Exercise.name', () => {
	const prior = workout('w0', new Date(2026, 9, 5, 10, 0), [
		{
			exerciseId: 'ex-1',
			name: 'Old Squat Name',
			sets: [set(100, 5, 0)],
			exercise: { name: 'Back Squat' }
		},
		{
			exerciseId: null,
			name: 'Legacy Press',
			sets: [set(60, 5, 0)]
		}
	]);
	const win = workout('w1', new Date(2026, 11, 2, 10, 0), [
		{
			exerciseId: 'ex-1',
			name: 'Back Squat',
			sets: [set(105, 5, 0)],
			exercise: { name: 'Back Squat' }
		},
		{
			exerciseId: null,
			name: 'Legacy Press',
			sets: [set(65, 5, 0)]
		}
	]);
	const res = computePersonalRecords([prior, win], WINDOW);
	expect(res.rows.length).toBe(2);
	const names = res.rows.map((r) => (r.kind === 'exercise' ? r.exerciseName : ''));
	expect(names).toEqual(['Back Squat', 'Legacy Press']);
});

test('stored kg loads are compared directly without double-converting LB workouts', () => {
	// Saved LB workout already has load converted to kg in Postgres (e.g. 225 lb stored as 225 * KG_PER_LB)
	const prior = workout('w0', new Date(2026, 9, 5, 10, 0), [
		{ name: 'Bench', weightUnit: 'LB', sets: [set(225 * KG_PER_LB, 5, 0)] }
	]);
	// Same 225 lb logged in KG must tie, NOT trigger a fake PR
	const sameInKg = workout('w1', new Date(2026, 11, 2, 10, 0), [
		{ name: 'Bench', weightUnit: 'KG', sets: [set(225 * KG_PER_LB, 5, 0)] }
	]);
	expect(computePersonalRecords([prior, sameInKg], WINDOW).totalRecords).toBe(0);
});

test('a win smaller than the display rounding is not a record', () => {
	const prior = workout('w0', new Date(2026, 9, 5, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 0)] }]);
	const hair = workout('w1', new Date(2026, 11, 1, 10, 0), [{ name: 'Squat', sets: [set(100.0004, 5, 0)] }]);
	expect(computePersonalRecords([prior, hair], WINDOW).totalRecords).toBe(0);
	const real = workout('w2', new Date(2026, 11, 1, 10, 0), [{ name: 'Squat', sets: [set(100.5, 5, 0)] }]);
	expect(computePersonalRecords([prior, real], WINDOW).totalRecords).toBeGreaterThan(0);
});

test('a clock change inside the week does not move a late-night workout to another day', () => {
	// Phone in New York: the clocks went back on Sun Nov 1 2026, so the week's days have different offsets
	const days = [
		{ key: '2026-10-30', start: new Date('2026-10-30T04:00:00Z') }, // UTC-4
		{ key: '2026-10-31', start: new Date('2026-10-31T04:00:00Z') },
		{ key: '2026-11-01', start: new Date('2026-11-01T04:00:00Z') },
		{ key: '2026-11-02', start: new Date('2026-11-02T05:00:00Z') }, // UTC-5
		{ key: '2026-11-03', start: new Date('2026-11-03T05:00:00Z') },
		{ key: '2026-11-04', start: new Date('2026-11-04T05:00:00Z') },
		{ key: '2026-11-05', start: new Date('2026-11-05T05:00:00Z') }
	];
	const win = { from: days[0].start, to: new Date('2026-11-06T03:00:00Z') };
	const prior = workout('w0', '2026-10-01T15:00:00Z', [{ name: 'Squat', sets: [set(100, 5, 0)] }]);
	// 23:30 on Oct 31 local (UTC-4) is 03:30Z Nov 1: one offset taken from today (UTC-5) would call it Oct 30
	const late = workout('w1', '2026-11-01T03:30:00Z', [{ name: 'Squat', sets: [set(110, 5, 0)] }]);
	const res = computePersonalRecords([prior, late], win, { days, utcOffsetMinutes: 300 });
	expect(res.rows[0].dayKey).toBe('2026-10-31');
});

test('recompute after deleting a record workout promotes the remaining workout or clears the PR', () => {
	const prior = workout('w0', new Date(2026, 9, 5, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 0)] }]);
	const tue = workout('w1', new Date(2026, 11, 1, 10, 0), [{ name: 'Squat', sets: [set(105, 5, 0)] }]);
	const thu = workout('w2', new Date(2026, 11, 3, 10, 0), [{ name: 'Squat', sets: [set(110, 5, 0)] }]);

	// Before deletion: both Thu (110 vs 105) and Tue (105 vs 100) show
	expect(computePersonalRecords([prior, tue, thu], WINDOW).rows.length).toBe(2);
	// Delete Tue: Thu now compares directly against prior 100 kg
	const afterDeleteTue = computePersonalRecords([prior, thu], WINDOW);
	expect(afterDeleteTue.rows.length).toBe(1);
	if (afterDeleteTue.rows[0].kind === 'exercise') {
		const w = afterDeleteTue.rows[0].items.find((i) => i.type === 'weight')!;
		expect(w.valueKg).toBe(110);
		expect(w.prevValueKg).toBe(100);
	}
	// Delete Thu too: 0 records
	expect(computePersonalRecords([prior], WINDOW).totalRecords).toBe(0);
});

test('lifetime milestone ladders: exact thresholds and highest-crossed-only when multiple crossed at once', () => {
	expect(workoutMilestoneThresholdsCrossed(9, 10)).toBe(10);
	expect(workoutMilestoneThresholdsCrossed(10, 24)).toBeNull();
	expect(workoutMilestoneThresholdsCrossed(24, 25)).toBe(25);
	expect(workoutMilestoneThresholdsCrossed(99, 100)).toBe(100);
	expect(workoutMilestoneThresholdsCrossed(149, 150)).toBe(150);
	expect(workoutMilestoneThresholdsCrossed(499, 500)).toBe(500);
	expect(workoutMilestoneThresholdsCrossed(500, 550)).toBeNull();
	expect(workoutMilestoneThresholdsCrossed(599, 600)).toBe(600);

	// Crossing multiple volume thresholds in one workout (8k -> 30k) returns ONLY highest (25,000)
	expect(volumeMilestoneThresholdsCrossed(8_000, 30_000)).toBe(25_000);
	expect(volumeMilestoneThresholdsCrossed(999_000, 1_500_000)).toBe(1_500_000);

	// Reps thresholds: 1k, 2.5k, 5k, 10k, 25k, 50k, 100k, every 50k
	expect(repsMilestoneThresholdsCrossed(900, 3_000)).toBe(2_500);
	expect(repsMilestoneThresholdsCrossed(100_000, 150_000)).toBe(150_000);
});

test('milestone rows carry the exact workoutId that crossed the highest threshold, respect homeWeightUnit, and sort after same-day PRs', () => {
	// 9 prior workouts totaling 9,000 lb volume and 990 reps
	const priors = Array.from({ length: 9 }, (_, idx) =>
		workout(`p${idx}`, new Date(2026, 9, 1 + idx, 10, 0), [
			{ name: 'Press', sets: [set(100 * KG_PER_LB, 10, 0), set(0, 100, 0, false)] }
		])
	);
	// Wait: set(0, 100) adds 100 reps and 0 volume -> each prior has 1000 lb volume and 110 reps!
	// 9 * 1000 lb = 9,000 lb; 9 * 110 = 990 reps.
	// 10th workout in window (Dec 3) has 200 lb * 10 = 2,000 lb -> crosses 10th workout, 10,000 lb volume, AND 1,000 reps!
	// Notice in KG: 11,000 lb ≈ 4,989 kg (< 10,000 kg), so Total Volume Milestone fires in LB, NOT in KG!
	const tenth = workout('w10', new Date(2026, 11, 3, 10, 0), [{ name: 'Press', sets: [set(200 * KG_PER_LB, 10, 0)] }]);

	const inLb = computePersonalRecords([...priors, tenth], WINDOW, { homeWeightUnit: 'LB' });
	// Day Dec 3 has: Press PR row first, then Workout Milestone (10), Total Volume Milestone (10,000 lb), Total Reps Milestone (1,000)
	expect(inLb.rows.map((r) => (r.kind === 'exercise' ? `ex:${r.exerciseName}` : `ms:${r.milestoneType}`))).toEqual([
		'ex:Press',
		'ms:workouts',
		'ms:volume',
		'ms:reps'
	]);
	const msWorkouts = inLb.rows[1];
	const msVol = inLb.rows[2];
	const msReps = inLb.rows[3];
	if (msWorkouts.kind !== 'milestone' || msVol.kind !== 'milestone' || msReps.kind !== 'milestone') {
		throw new Error('expected milestone rows');
	}
	expect(msWorkouts.workoutId).toBe('w10');
	expect(msWorkouts.threshold).toBe(10);
	expect(msVol.workoutId).toBe('w10');
	expect(msVol.threshold).toBe(10_000);
	expect(msReps.workoutId).toBe('w10');
	expect(msReps.threshold).toBe(1_000);

	// In KG, 11,000 lb is ~4,989 kg, so Total Volume Milestone does NOT fire
	const inKg = computePersonalRecords([...priors, tenth], WINDOW, { homeWeightUnit: 'KG' });
	expect(inKg.rows.filter((r) => r.kind === 'milestone').map((r) => r.milestoneType)).toEqual(['workouts', 'reps']);
});

test('localStorage cache drops rows whose record date has aged out of the rolling 7-day window', async () => {
	const { readPersonalRecordsCache, savePersonalRecordsCache } = await import(
		'../../src/routes/dashboard/personalRecordsCache'
	);
	const prior = workout('w0', new Date(2026, 9, 1, 10, 0), [{ name: 'Squat', sets: [set(100, 5, 0)] }]);
	const old = workout('w1', new Date(2026, 10, 29, 10, 0), [{ name: 'Squat', sets: [set(105, 5, 0)] }]);
	const fresh = workout('w2', new Date(2026, 11, 3, 10, 0), [{ name: 'Squat', sets: [set(110, 5, 0)] }]);

	const initial = computePersonalRecords([prior, old, fresh], WINDOW);
	expect(initial.rows.length).toBe(2);

	const store = new Map<string, string>();
	const storage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => {
			store.set(k, v);
		}
	};
	savePersonalRecordsCache(storage, 'u1', initial);

	// Two days later: window starts Dec 1, so Nov 29 row has aged out while Dec 3 row stays
	const moved = readPersonalRecordsCache(
		storage,
		'u1',
		new Date(2026, 11, 1, 0, 0, 0),
		new Date(2026, 11, 7, 12, 0, 0)
	);
	expect(moved?.rows.length).toBe(1);
	expect(moved?.rows[0].dayKey).toBe('2026-12-03');
	expect(moved?.totalRecords).toBe(initial.rows[0].kind === 'exercise' ? initial.rows[0].items.length : 1);

	// A save from another version of the card is ignored
	store.set('personalRecords:u2', JSON.stringify({ rows: initial.rows }));
	expect(readPersonalRecordsCache(storage, 'u2', new Date(2026, 10, 29), new Date(2026, 11, 5, 12))).toBeNull();

	// Switching homeWeightUnit drops cached volume milestones from the previous unit while keeping exercise PR rows
	const priors = Array.from({ length: 9 }, (_, idx) =>
		workout(`p${idx}`, new Date(2026, 9, 1 + idx, 10, 0), [{ name: 'Press', sets: [set(100 * KG_PER_LB, 10, 0)] }])
	);
	const tenth = workout('w10', new Date(2026, 11, 3, 10, 0), [{ name: 'Press', sets: [set(200 * KG_PER_LB, 10, 0)] }]);
	const withVol = computePersonalRecords([...priors, tenth], WINDOW, { homeWeightUnit: 'LB' });
	savePersonalRecordsCache(storage, 'u3', withVol, 'LB');
	expect(
		readPersonalRecordsCache(storage, 'u3', WINDOW.from, WINDOW.to, 'LB')?.rows.some(
			(r) => r.kind === 'milestone' && r.milestoneType === 'volume'
		)
	).toBe(true);
	const asKg = readPersonalRecordsCache(storage, 'u3', WINDOW.from, WINDOW.to, 'KG');
	expect(asKg?.rows.some((r) => r.kind === 'milestone' && r.milestoneType === 'volume')).toBe(false);
	expect(asKg?.rows.some((r) => r.kind === 'exercise' && r.exerciseName === 'Press')).toBe(true);
});

test('legacy row without exerciseId still groups with a renamed exercise when Exercise.name matches', () => {
	const legacy = workout('w0', new Date(2026, 9, 5, 10, 0), [
		{ exerciseId: null, name: 'Old Press', sets: [set(60, 5, 0)], exercise: { name: 'Overhead Press' } }
	]);
	const current = workout('w1', new Date(2026, 11, 2, 10, 0), [
		{ exerciseId: null, name: 'Overhead Press', sets: [set(65, 5, 0)], exercise: { name: 'Overhead Press' } }
	]);
	const res = computePersonalRecords([legacy, current], WINDOW);
	expect(res.rows.length).toBe(1);
	if (res.rows[0].kind === 'exercise') expect(res.rows[0].exerciseName).toBe('Overhead Press');
});

test('the prev best date is formatted from its exact time, in the phone local time', () => {
	// 23:45 and 00:15 local are different days, whatever the offset; the label follows the instant
	expect(formatPrevDate(new Date(2026, 9, 12, 23, 45).toISOString())).toBe('Oct 12');
	expect(formatPrevDate(new Date(2026, 9, 13, 0, 15).toISOString())).toBe('Oct 13');
});
