/**
 * Personal records and lifetime milestones achieved in the rolling past 7 days, computed purely
 * from existing workout history so the server, client cache, and unit tests share exact rules.
 */
import { estimatedOneRepMax } from './oneRepMax';
import { getExerciseVolume, getSetVolume } from './workoutUtils';
import { fromKg, isLevelUnit, roundWeight, unitLabel } from './weightUnits';
import { distanceUnitLabel, formatDuration, fromMeters, roundDistance } from './distanceUnits';
import { measureOfSets } from './measure';
import type { DistanceUnit, ExerciseMeasure, WeightUnit } from './prismaEnums';

export type PersonalRecordType =
	| '1rm'
	| 'weight'
	| 'setVolume'
	| 'sessionVolume'
	| 'sessionReps'
	| 'distance'
	| 'duration';

export type MilestoneType = 'workouts' | 'volume' | 'reps';

export const RECORD_TYPE_ORDER: readonly PersonalRecordType[] = [
	'1rm',
	'weight',
	'setVolume',
	'sessionVolume',
	'sessionReps',
	'distance',
	'duration'
];

export const SET_LEVEL_RECORD_TYPES: readonly PersonalRecordType[] = [
	'1rm',
	'weight',
	'setVolume',
	'distance',
	'duration'
];

export const SESSION_LEVEL_RECORD_TYPES: readonly PersonalRecordType[] = ['sessionVolume', 'sessionReps'];

export const RECORD_SHORT_LABELS: Record<PersonalRecordType, string> = {
	'1rm': '1RM',
	weight: 'Weight',
	setVolume: 'Set Volume',
	sessionVolume: 'Session Volume',
	sessionReps: 'Session Reps',
	distance: 'Distance',
	duration: 'Duration'
};

export const MILESTONE_ORDER: readonly MilestoneType[] = ['workouts', 'volume', 'reps'];

export const MILESTONE_HEADLINES: Record<MilestoneType, string> = {
	workouts: 'Workout Milestone',
	volume: 'Total Volume Milestone',
	reps: 'Total Reps Milestone'
};

export type PersonalRecordSet = {
	reps: number;
	load: number;
	RIR: number;
	skipped: boolean;
	timeSeconds?: number | null;
	distanceMeters?: number | null;
	/** Optional 0-based UI set index for mapping live set-level medals back to the card's rows */
	uiSetIndex?: number;
	miniSets: { reps: number; load: number; RIR: number }[];
};

export type PersonalRecordWorkoutExercise = {
	exerciseId?: string | null;
	name: string;
	weightUnit: WeightUnit;
	bodyweightFraction: number | null;
	weightSetId?: string | null;
	sets: PersonalRecordSet[];
	exercise?: {
		name: string;
		repsOnly: boolean;
		assisted: boolean;
		distanceUnit: DistanceUnit | null;
	} | null;
};

export type PersonalRecordWorkout = {
	id: string;
	startedAt: Date | string;
	userBodyweight: number;
	workoutExercises: PersonalRecordWorkoutExercise[];
};

export type PersonalRecordItem =
	| {
			type: '1rm';
			valueKg: number;
			prevValueKg: number;
			prevAt: string;
			prevDayKey: string;
			setLoadKg: number;
			setReps: number;
			setRIR: number;
			bodyweightFraction: number | null;
	  }
	| {
			type: 'weight';
			valueKg: number;
			prevValueKg: number;
			prevAt: string;
			prevDayKey: string;
	  }
	| {
			type: 'setVolume';
			valueKg: number;
			prevValueKg: number;
			prevAt: string;
			prevDayKey: string;
			setLoadKg: number;
			setReps: number;
			hasMiniSets: boolean;
			bodyweightFraction: number | null;
	  }
	| {
			type: 'sessionVolume';
			valueKg: number;
			prevValueKg: number;
			prevAt: string;
			prevDayKey: string;
	  }
	| {
			type: 'sessionReps';
			value: number;
			prevValue: number;
			prevAt: string;
			prevDayKey: string;
	  }
	| {
			type: 'distance';
			valueMeters: number;
			prevValueMeters: number;
			prevAt: string;
			prevDayKey: string;
	  }
	| {
			type: 'duration';
			valueSeconds: number;
			prevValueSeconds: number;
			prevAt: string;
			prevDayKey: string;
	  };

export type PersonalRecordExerciseRow = {
	kind: 'exercise';
	exerciseKey: string;
	exerciseName: string;
	distanceUnit: DistanceUnit;
	dayKey: string;
	achievedAt: string;
	headline: string;
	items: PersonalRecordItem[];
};

export type PersonalRecordMilestoneRow = {
	kind: 'milestone';
	milestoneType: MilestoneType;
	threshold: number;
	workoutId: string;
	dayKey: string;
	achievedAt: string;
	headline: string;
};

export type PersonalRecordRow = PersonalRecordExerciseRow | PersonalRecordMilestoneRow;

export type PersonalRecordsResult = {
	rows: PersonalRecordRow[];
	totalRecords: number;
};

/** Rolling past 7 local calendar days (today plus the 6 days before it, from local midnight to `now`) */
export function personalRecordsWindow(now: Date): { from: Date; to: Date } {
	const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	from.setDate(from.getDate() - 6);
	return { from, to: now };
}

/** Local YYYY-MM-DD in the device's calendar */
export function localDateKey(date: Date): string {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

const EPSILON = 1e-6;

function beats(next: number, prev: number): boolean {
	return next > prev + EPSILON;
}

/** Highest threshold in [10, 25, 50, 100, 150..500 by 50, 600+ by 100] crossed when moving from `before` to `after` */
export function workoutMilestoneThresholdsCrossed(before: number, after: number): number | null {
	if (after <= before) return null;
	let highest: number | null = null;
	for (const fixed of [10, 25, 50, 100]) {
		if (before < fixed && after >= fixed) highest = fixed;
	}
	for (let t = 150; t <= 500 && t <= after; t += 50) {
		if (before < t && after >= t) highest = t;
	}
	if (after >= 600) {
		const top = Math.floor(after / 100) * 100;
		if (top > before) highest = top;
	}
	return highest;
}

/** Highest threshold in [10k, 25k, 50k, 100k, 250k, 500k, 1M, then every 500k] crossed from `before` to `after` */
export function volumeMilestoneThresholdsCrossed(before: number, after: number): number | null {
	if (after <= before) return null;
	let highest: number | null = null;
	for (const fixed of [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000]) {
		if (before < fixed && after >= fixed) highest = fixed;
	}
	if (after >= 1_500_000) {
		const top = Math.floor(after / 500_000) * 500_000;
		if (top > before) highest = top;
	}
	return highest;
}

/** Highest threshold in [1k, 2.5k, 5k, 10k, 25k, 50k, 100k, then every 50k] crossed from `before` to `after` */
export function repsMilestoneThresholdsCrossed(before: number, after: number): number | null {
	if (after <= before) return null;
	let highest: number | null = null;
	for (const fixed of [1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000]) {
		if (before < fixed && after >= fixed) highest = fixed;
	}
	if (after >= 150_000) {
		const top = Math.floor(after / 50_000) * 50_000;
		if (top > before) highest = top;
	}
	return highest;
}

// The ladders the crossing functions above climb, for the Profile's shelf. The lists must stay in step with them
// (a test checks the highest rung at or below a total is what the crossing from nothing gives)
const LADDERS: Record<MilestoneType, { fixed: readonly number[]; tailFrom: number; step: number }> = {
	workouts: { fixed: [10, 25, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500], tailFrom: 600, step: 100 },
	volume: { fixed: [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000], tailFrom: 1_500_000, step: 500_000 },
	reps: { fixed: [1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000], tailFrom: 150_000, step: 50_000 }
};

/** Every milestone of a counter at or below `upTo`, lowest first */
export function milestoneLadder(counter: MilestoneType, upTo: number): number[] {
	const { fixed, tailFrom, step } = LADDERS[counter];
	const rungs = fixed.filter((threshold) => threshold <= upTo);
	for (let threshold = tailFrom; threshold <= upTo; threshold += step) rungs.push(threshold);
	return rungs;
}

/** The first milestone of a counter above `total` */
export function nextMilestone(counter: MilestoneType, total: number): number {
	const { fixed, tailFrom, step } = LADDERS[counter];
	const rung = fixed.find((threshold) => threshold > total);
	if (rung !== undefined) return rung;
	if (total < tailFrom) return tailFrom;
	return tailFrom + (Math.floor((total - tailFrom) / step) + 1) * step;
}

/** A lifetime volume in the home unit, rounded the one way every milestone is judged */
export function lifetimeVolumeInUnit(volumeKg: number, unit: WeightUnit): number {
	return roundWeight(fromKg(volumeKg, isLevelUnit(unit) ? 'KG' : unit));
}

export type BestEntry = { value: number; at: string; dayKey: string };

export type ExerciseBests = {
	oneRm?: BestEntry;
	weight?: BestEntry;
	setVolume?: BestEntry;
	sessionVolume?: BestEntry;
	sessionReps?: BestEntry;
	distance?: BestEntry;
	duration?: BestEntry;
};

export type ExerciseLiveBaseline = {
	exerciseId: string | null;
	bodyweightFraction: number | null;
	repsOnly: boolean;
	assisted: boolean;
	measure: ExerciseMeasure;
	distanceUnit: DistanceUnit;
	/** Raw bests from saved workouts on days strictly before workoutDayKey */
	preDayBests: ExerciseBests;
	/**
	 * First-day baseline from earlier saved workouts ON workoutDayKey (for metrics with no preDayBests),
	 * frozen once a saved workout today earned a visible medal for that metric.
	 */
	firstDayBests: ExerciseBests;
	/** Raw bests across all saved workouts through workoutDayKey (pre-day + saved today) */
	throughTodayBests: ExerciseBests;
	/** Merged visible medals already earned by saved workouts on workoutDayKey */
	savedTodayMedals: Partial<Record<PersonalRecordType, PersonalRecordItem>>;
};

export type LiveExerciseRecordResult = {
	setMedalsByIndex: Map<number, PersonalRecordItem[]>;
	sessionMedals: PersonalRecordItem[];
	allItems: PersonalRecordItem[];
};

function isAssistedWorkoutExercise(
	ex: PersonalRecordWorkoutExercise,
	assistanceWeightSetIds: ReadonlySet<string>
): boolean {
	if (ex.exercise?.assisted) return true;
	if (ex.weightSetId && assistanceWeightSetIds.has(ex.weightSetId)) return true;
	// Negative stored loads only exist on assistance sets
	return ex.sets.some((set) => !set.skipped && set.load < 0);
}

/** Grouping key for an exercise row: `id:<exerciseId>` when linked, else `name:<exercise?.name ?? name>` */
export function exerciseKeyOf(
	ex: Pick<PersonalRecordWorkoutExercise, 'exerciseId' | 'name'> & {
		exercise?: { name: string } | null;
	}
): string {
	return ex.exerciseId ? `id:${ex.exerciseId}` : `name:${ex.exercise?.name ?? ex.name}`;
}

export type PersonalRecordExerciseScope = {
	linkedIds: string[];
	unlinkedNames: string[];
};

/**
 * Builds the exact exercise scope for loading prior history from a set of window workouts, using
 * `exerciseKeyOf` directly so linked (`id:...`) and unlinked (`name:...`) rows never drift from the reducer.
 */
export function collectPersonalRecordExerciseScope(
	workouts: readonly {
		workoutExercises: readonly (Pick<PersonalRecordWorkoutExercise, 'exerciseId' | 'name'> & {
			exercise?: { name: string } | null;
		})[];
	}[]
): PersonalRecordExerciseScope {
	const linked = new Set<string>();
	const unlinked = new Set<string>();
	for (const workout of workouts) {
		for (const ex of workout.workoutExercises) {
			const key = exerciseKeyOf(ex);
			if (key.startsWith('id:')) linked.add(key.slice(3));
			else if (key.startsWith('name:')) unlinked.add(key.slice(5));
		}
	}
	return { linkedIds: [...linked], unlinkedNames: [...unlinked] };
}

/**
 * Total non-skipped reps (including mini-sets) in a workout.
 * Keep in sync with `fetchPriorLifetimeTotals` in `$lib/server/personalRecordsSql.ts`.
 */
function workoutReps(workout: PersonalRecordWorkout): number {
	let reps = 0;
	for (const ex of workout.workoutExercises) {
		for (const set of ex.sets) {
			if (set.skipped) continue;
			reps += set.reps + set.miniSets.reduce((sum, mini) => sum + mini.reps, 0);
		}
	}
	return reps;
}

/**
 * Total non-skipped volume in kg in a workout.
 * Keep in sync with `fetchPriorLifetimeTotals` in `$lib/server/personalRecordsSql.ts`.
 */
function workoutVolumeKg(workout: PersonalRecordWorkout): number {
	let volume = 0;
	for (const ex of workout.workoutExercises) {
		volume += getExerciseVolume(ex, workout.userBodyweight);
	}
	return volume;
}

/**
 * One walk over the workouts, oldest first: the lifetime totals, and the workout in which each milestone of each
 * counter was first reached (volume rounded in the home unit as the reducer does). Both come from the same
 * workouts, so every milestone up to a total has its workout.
 */
export function milestoneWalk(
	workouts: readonly PersonalRecordWorkout[],
	homeWeightUnit: WeightUnit
): { totals: PriorLifetimeTotals; workoutIds: Record<MilestoneType, Map<number, string>> } {
	const workoutIds: Record<MilestoneType, Map<number, string>> = {
		workouts: new Map(),
		volume: new Map(),
		reps: new Map()
	};
	const sorted = [...workouts].sort(
		(a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime() || a.id.localeCompare(b.id)
	);
	const totals: PriorLifetimeTotals = { workouts: 0, volumeKg: 0, reps: 0 };
	// The next rung of each counter still to be reached: a workout only walks the rungs it crosses
	const next: Record<MilestoneType, number> = {
		workouts: nextMilestone('workouts', 0),
		volume: nextMilestone('volume', 0),
		reps: nextMilestone('reps', 0)
	};
	for (const workout of sorted) {
		totals.workouts += 1;
		totals.volumeKg += workoutVolumeKg(workout);
		totals.reps += workoutReps(workout);
		const after = {
			workouts: totals.workouts,
			volume: lifetimeVolumeInUnit(totals.volumeKg, homeWeightUnit),
			reps: totals.reps
		};
		for (const counter of MILESTONE_ORDER) {
			while (next[counter] <= after[counter]) {
				workoutIds[counter].set(next[counter], workout.id);
				next[counter] = nextMilestone(counter, next[counter]);
			}
		}
	}
	return { totals, workoutIds };
}

/** Day keys (YYYY-MM-DD) in an IANA time zone, daylight saving included; an unknown or missing zone is UTC */
export function dayKeyInTimeZone(timeZone: string | undefined): (date: Date) => string {
	const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
	let format: Intl.DateTimeFormat;
	try {
		format = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timeZone ?? 'UTC' });
	} catch {
		format = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' });
	}
	return (date) => format.format(date);
}

/** Calendar YYYY-MM-DD at a client UTC offset (minutes from `Date.prototype.getTimezoneOffset()`) */
export function offsetDateKey(date: Date, utcOffsetMinutes: number): string {
	const shifted = new Date(date.getTime() - utcOffsetMinutes * 60_000);
	const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
	const day = String(shifted.getUTCDate()).padStart(2, '0');
	return `${shifted.getUTCFullYear()}-${month}-${day}`;
}

/** True when the new and previous values read the same once rounded for display */
function sameWhenShown(item: PersonalRecordItem, unit: WeightUnit, distanceUnit: DistanceUnit): boolean {
	switch (item.type) {
		case '1rm':
		case 'weight':
		case 'setVolume':
		case 'sessionVolume':
			return roundWeight(fromKg(item.valueKg, unit)) === roundWeight(fromKg(item.prevValueKg, unit));
		case 'distance':
			return (
				roundDistance(fromMeters(item.valueMeters, distanceUnit)) ===
				roundDistance(fromMeters(item.prevValueMeters, distanceUnit))
			);
		default:
			return false;
	}
}

/** One local calendar day of the phone's window: its YYYY-MM-DD and the instant its local midnight starts */
export type PersonalRecordsDay = { key: string; start: Date };

/**
 * The window's local days, each with its own midnight. A clock change inside the week moves the offset
 * part-way through, so each day is placed by its own midnight and not by one offset for the whole week.
 */
export function personalRecordsDays(now: Date): PersonalRecordsDay[] {
	const first = personalRecordsWindow(now).from;
	return Array.from({ length: 7 }, (_, i) => {
		const start = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
		return { key: localDateKey(start), start };
	});
}

/** Day key for an instant from the phone's own day starts; earlier instants use `fallbackOffsetMinutes` */
function dayKeyFromStarts(days: readonly PersonalRecordsDay[], fallbackOffsetMinutes: number): (d: Date) => string {
	const sortedDays = [...days].sort((a, b) => a.start.getTime() - b.start.getTime());
	return (date) => {
		const ms = date.getTime();
		let found: PersonalRecordsDay | undefined;
		for (const day of sortedDays) {
			if (day.start.getTime() <= ms) found = day;
			else break;
		}
		return found ? found.key : offsetDateKey(date, fallbackOffsetMinutes);
	};
}

/** Pre-window (`startedAt < window.from`) lifetime totals computed across all of a user's workouts */
export type PriorLifetimeTotals = {
	workouts: number;
	volumeKg: number;
	reps: number;
};

export type ComputePersonalRecordsOptions = {
	homeWeightUnit?: WeightUnit;
	assistanceWeightSetIds?: ReadonlySet<string>;
	/** Client `new Date().getTimezoneOffset()` so server day keys match the phone's local calendar */
	utcOffsetMinutes?: number;
	/** The phone's window days (see personalRecordsDays); they take priority over utcOffsetMinutes inside the window */
	days?: readonly PersonalRecordsDay[];
	/** Optional day-key function; defaults to offsetDateKey (when utcOffsetMinutes given) or localDateKey */
	dayKeyOf?: (date: Date) => string;
	/**
	 * Optional pre-window (`startedAt < window.from`) lifetime totals across all workouts. When supplied,
	 * pre-window entries in `workouts` may be scoped to only this week's exercises: they still establish
	 * per-exercise `bestsByExercise`, while lifetime counters start from `priorTotals`.
	 */
	priorTotals?: PriorLifetimeTotals;
};

export function headlineForItems(items: readonly PersonalRecordItem[]): string {
	if (items.length === 1) return `PR ${RECORD_SHORT_LABELS[items[0].type]}`;
	return `PR ${items.map((item) => RECORD_SHORT_LABELS[item.type]).join(' · ')}`;
}

type EvaluatedMetrics =
	| { kind: 'distance'; maxMeters: number; setIndex: number }
	| { kind: 'duration'; maxSeconds: number; setIndex: number }
	| { kind: 'repsOnlyStrength'; sessionReps: number }
	| {
			kind: 'weightedStrength';
			oneRm: {
				estimateKg: number;
				loadKg: number;
				reps: number;
				RIR: number;
				setIndex: number;
			} | null;
			maxLoadKg: number | null;
			maxLoadSetIndex: number | null;
			bestSetVol: {
				volumeKg: number;
				loadKg: number;
				reps: number;
				hasMiniSets: boolean;
				setIndex: number;
			} | null;
			sessionVolumeKg: number | null;
			sessionReps: number | null;
			bodyweightFraction: number | null;
	  };

function evaluateExerciseMetrics(
	ex: PersonalRecordWorkoutExercise,
	userBodyweight: number,
	assistanceIds: ReadonlySet<string>
): EvaluatedMetrics | null {
	const doneSets = ex.sets
		.map((set, fallbackIdx) => ({ set, setIndex: set.uiSetIndex ?? fallbackIdx }))
		.filter(({ set }) => !set.skipped);
	if (doneSets.length === 0) return null;

	const measure = measureOfSets(ex.sets);
	if (measure === 'DistanceTime') {
		let maxMeters = 0;
		let setIndex = -1;
		for (const { set, setIndex: idx } of doneSets) {
			if (set.distanceMeters != null && set.distanceMeters > 0) {
				if (setIndex === -1 || beats(set.distanceMeters, maxMeters)) {
					maxMeters = set.distanceMeters;
					setIndex = idx;
				}
			}
		}
		return maxMeters > 0 ? { kind: 'distance', maxMeters, setIndex } : null;
	}
	if (measure === 'Time') {
		let maxSeconds = 0;
		let setIndex = -1;
		for (const { set, setIndex: idx } of doneSets) {
			if (set.timeSeconds != null && set.timeSeconds > 0) {
				if (setIndex === -1 || beats(set.timeSeconds, maxSeconds)) {
					maxSeconds = set.timeSeconds;
					setIndex = idx;
				}
			}
		}
		return maxSeconds > 0 ? { kind: 'duration', maxSeconds, setIndex } : null;
	}

	// Reps-measured exercise
	let sessionReps = 0;
	for (const { set } of doneSets) {
		sessionReps += set.reps + set.miniSets.reduce((sum, mini) => sum + mini.reps, 0);
	}

	const repsOnly = ex.exercise?.repsOnly ?? false;
	const levels = isLevelUnit(ex.weightUnit);
	const assisted = isAssistedWorkoutExercise(ex, assistanceIds);

	if (repsOnly || levels || assisted) {
		return {
			kind: 'repsOnlyStrength',
			sessionReps
		};
	}

	const share = (ex.bodyweightFraction ?? 0) * userBodyweight;
	let bestOneRm: {
		estimateKg: number;
		loadKg: number;
		reps: number;
		RIR: number;
		setIndex: number;
	} | null = null;
	let maxLoadKg = 0;
	let maxLoadSetIndex: number | null = null;
	let bestSetVol: {
		volumeKg: number;
		loadKg: number;
		reps: number;
		hasMiniSets: boolean;
		setIndex: number;
	} | null = null;

	for (const { set, setIndex: idx } of doneSets) {
		const estimateKg = estimatedOneRepMax(set.load, set.reps, set.RIR, share);
		if (estimateKg !== null && (bestOneRm === null || beats(estimateKg, bestOneRm.estimateKg))) {
			bestOneRm = { estimateKg, loadKg: set.load, reps: set.reps, RIR: set.RIR, setIndex: idx };
		}
		if (set.reps >= 1 && set.load > 0 && (maxLoadSetIndex === null || beats(set.load, maxLoadKg))) {
			maxLoadKg = set.load;
			maxLoadSetIndex = idx;
		}
		const vol = getSetVolume(set, userBodyweight, ex.bodyweightFraction);
		if (vol > 0 && (bestSetVol === null || beats(vol, bestSetVol.volumeKg))) {
			bestSetVol = {
				volumeKg: vol,
				loadKg: set.load,
				reps: set.reps,
				hasMiniSets: set.miniSets.length > 0,
				setIndex: idx
			};
		}
	}

	const sessionVolumeKg = getExerciseVolume(ex, userBodyweight);

	return {
		kind: 'weightedStrength',
		oneRm: bestOneRm,
		maxLoadKg: maxLoadKg > 0 ? maxLoadKg : null,
		maxLoadSetIndex,
		bestSetVol,
		sessionVolumeKg: sessionVolumeKg > 0 ? sessionVolumeKg : null,
		sessionReps: sessionReps > 0 ? sessionReps : null,
		bodyweightFraction: ex.bodyweightFraction
	};
}

function updateBest(current: BestEntry | undefined, value: number, at: string, dayKey: string): BestEntry {
	if (!current || beats(value, current.value)) return { value, at, dayKey };
	return current;
}

function applyMetricsToBests(bests: ExerciseBests, metrics: EvaluatedMetrics, at: string, dayKey: string): void {
	if (metrics.kind === 'distance') {
		bests.distance = updateBest(bests.distance, metrics.maxMeters, at, dayKey);
	} else if (metrics.kind === 'duration') {
		bests.duration = updateBest(bests.duration, metrics.maxSeconds, at, dayKey);
	} else if (metrics.kind === 'repsOnlyStrength') {
		if (metrics.sessionReps > 0) {
			bests.sessionReps = updateBest(bests.sessionReps, metrics.sessionReps, at, dayKey);
		}
	} else {
		if (metrics.oneRm) bests.oneRm = updateBest(bests.oneRm, metrics.oneRm.estimateKg, at, dayKey);
		if (metrics.maxLoadKg !== null) bests.weight = updateBest(bests.weight, metrics.maxLoadKg, at, dayKey);
		if (metrics.bestSetVol) {
			bests.setVolume = updateBest(bests.setVolume, metrics.bestSetVol.volumeKg, at, dayKey);
		}
		if (metrics.sessionVolumeKg !== null) {
			bests.sessionVolume = updateBest(bests.sessionVolume, metrics.sessionVolumeKg, at, dayKey);
		}
		if (metrics.sessionReps !== null) {
			bests.sessionReps = updateBest(bests.sessionReps, metrics.sessionReps, at, dayKey);
		}
	}
}

type MetricCandidate = {
	field: keyof ExerciseBests;
	rawValue: number;
	setIndex: number | null;
	buildItem: (prior: BestEntry) => PersonalRecordItem;
};

function metricCandidatesOf(metrics: EvaluatedMetrics): MetricCandidate[] {
	if (metrics.kind === 'distance') {
		return [
			{
				field: 'distance',
				rawValue: metrics.maxMeters,
				setIndex: metrics.setIndex,
				buildItem: (prior) => ({
					type: 'distance',
					valueMeters: metrics.maxMeters,
					prevValueMeters: prior.value,
					prevAt: prior.at,
					prevDayKey: prior.dayKey
				})
			}
		];
	}
	if (metrics.kind === 'duration') {
		return [
			{
				field: 'duration',
				rawValue: metrics.maxSeconds,
				setIndex: metrics.setIndex,
				buildItem: (prior) => ({
					type: 'duration',
					valueSeconds: metrics.maxSeconds,
					prevValueSeconds: prior.value,
					prevAt: prior.at,
					prevDayKey: prior.dayKey
				})
			}
		];
	}
	if (metrics.kind === 'repsOnlyStrength') {
		if (metrics.sessionReps <= 0) return [];
		return [
			{
				field: 'sessionReps',
				rawValue: metrics.sessionReps,
				setIndex: null,
				buildItem: (prior) => ({
					type: 'sessionReps',
					value: metrics.sessionReps,
					prevValue: prior.value,
					prevAt: prior.at,
					prevDayKey: prior.dayKey
				})
			}
		];
	}

	const out: MetricCandidate[] = [];
	if (metrics.oneRm) {
		const oneRm = metrics.oneRm;
		out.push({
			field: 'oneRm',
			rawValue: oneRm.estimateKg,
			setIndex: oneRm.setIndex,
			buildItem: (prior) => ({
				type: '1rm',
				valueKg: oneRm.estimateKg,
				prevValueKg: prior.value,
				prevAt: prior.at,
				prevDayKey: prior.dayKey,
				setLoadKg: oneRm.loadKg,
				setReps: oneRm.reps,
				setRIR: oneRm.RIR,
				bodyweightFraction: metrics.bodyweightFraction
			})
		});
	}
	if (metrics.maxLoadKg !== null) {
		const maxLoadKg = metrics.maxLoadKg;
		out.push({
			field: 'weight',
			rawValue: maxLoadKg,
			setIndex: metrics.maxLoadSetIndex,
			buildItem: (prior) => ({
				type: 'weight',
				valueKg: maxLoadKg,
				prevValueKg: prior.value,
				prevAt: prior.at,
				prevDayKey: prior.dayKey
			})
		});
	}
	if (metrics.bestSetVol) {
		const bestSetVol = metrics.bestSetVol;
		out.push({
			field: 'setVolume',
			rawValue: bestSetVol.volumeKg,
			setIndex: bestSetVol.setIndex,
			buildItem: (prior) => ({
				type: 'setVolume',
				valueKg: bestSetVol.volumeKg,
				prevValueKg: prior.value,
				prevAt: prior.at,
				prevDayKey: prior.dayKey,
				setLoadKg: bestSetVol.loadKg,
				setReps: bestSetVol.reps,
				hasMiniSets: bestSetVol.hasMiniSets,
				bodyweightFraction: metrics.bodyweightFraction
			})
		});
	}
	if (metrics.sessionVolumeKg !== null) {
		const sessionVolumeKg = metrics.sessionVolumeKg;
		out.push({
			field: 'sessionVolume',
			rawValue: sessionVolumeKg,
			setIndex: null,
			buildItem: (prior) => ({
				type: 'sessionVolume',
				valueKg: sessionVolumeKg,
				prevValueKg: prior.value,
				prevAt: prior.at,
				prevDayKey: prior.dayKey
			})
		});
	}
	if (metrics.sessionReps !== null) {
		const sessionReps = metrics.sessionReps;
		out.push({
			field: 'sessionReps',
			rawValue: sessionReps,
			setIndex: null,
			buildItem: (prior) => ({
				type: 'sessionReps',
				value: sessionReps,
				prevValue: prior.value,
				prevAt: prior.at,
				prevDayKey: prior.dayKey
			})
		});
	}
	return out;
}

const BEST_FIELD_TO_RECORD_TYPE: Record<keyof ExerciseBests, PersonalRecordType> = {
	oneRm: '1rm',
	weight: 'weight',
	setVolume: 'setVolume',
	sessionVolume: 'sessionVolume',
	sessionReps: 'sessionReps',
	distance: 'distance',
	duration: 'duration'
};

/**
 * Computes all personal records and lifetime milestones set inside `[window.from, window.to)`.
 * Workouts are walked chronologically:
 * - Same-day workouts for the same exercise merge into a single row showing the best value achieved
 *   that day, compared against the all-time best before that day's first workout.
 * - First-ever log of a metric sets the baseline and earns no medal; if a later workout on that same
 *   first day visibly beats it, it earns a medal (e.g. 100 -> 105 -> 110 on Day 1 yields 110, prev 100).
 * - Gains smaller than display rounding advance the raw baseline without earning a medal.
 * - Different days in the window compare against the running best (so an exercise can PR twice in a week).
 */
export function computePersonalRecords(
	workouts: readonly PersonalRecordWorkout[],
	window: { from: Date; to: Date },
	options: ComputePersonalRecordsOptions = {}
): PersonalRecordsResult {
	const homeUnit: WeightUnit = isLevelUnit(options.homeWeightUnit) ? 'KG' : (options.homeWeightUnit ?? 'KG');
	const assistanceIds = options.assistanceWeightSetIds ?? new Set<string>();
	const dayKeyOf =
		options.dayKeyOf ??
		(options.days && options.days.length > 0
			? dayKeyFromStarts(options.days, options.utcOffsetMinutes ?? 0)
			: typeof options.utcOffsetMinutes === 'number'
				? (d: Date) => offsetDateKey(d, options.utcOffsetMinutes!)
				: localDateKey);

	const fromMs = window.from.getTime();
	const toMs = window.to.getTime();

	const sorted = workouts
		.map((w) => ({ workout: w, startedAt: new Date(w.startedAt) }))
		.filter(({ startedAt }) => !Number.isNaN(startedAt.getTime()) && startedAt.getTime() < toMs)
		.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.workout.id.localeCompare(b.workout.id));

	const bestsByExercise = new Map<string, ExerciseBests>();
	const latestNameByKey = new Map<string, string>();
	const distanceUnitByKey = new Map<string, DistanceUnit>();

	// Track latest exercise display name & distanceUnit across all workouts
	for (const { workout } of sorted) {
		for (const ex of workout.workoutExercises) {
			const key = exerciseKeyOf(ex);
			latestNameByKey.set(key, ex.exercise?.name ?? ex.name);
			if (ex.exercise?.distanceUnit) distanceUnitByKey.set(key, ex.exercise.distanceUnit);
		}
	}

	let totalWorkouts = options.priorTotals?.workouts ?? 0;
	let totalVolumeKg = options.priorTotals?.volumeKg ?? 0;
	let totalReps = options.priorTotals?.reps ?? 0;

	// Single conversion & rounding point for volume milestones so summing kg in SQL vs JS never drifts at a threshold
	const volumeInHomeUnit = (kg: number) => lifetimeVolumeInUnit(kg, homeUnit);

	// Highest milestone crossed inside the window per counter
	const milestonesCrossed = new Map<
		MilestoneType,
		{ threshold: number; workoutId: string; dayKey: string; achievedAt: string }
	>();

	const applyWorkoutToBests = (workout: PersonalRecordWorkout, startedAt: Date) => {
		const at = startedAt.toISOString();
		const dayKey = dayKeyOf(startedAt);
		for (const ex of workout.workoutExercises) {
			const metrics = evaluateExerciseMetrics(ex, workout.userBodyweight, assistanceIds);
			if (!metrics) continue;
			const key = exerciseKeyOf(ex);
			const bests = bestsByExercise.get(key) ?? {};
			applyMetricsToBests(bests, metrics, at, dayKey);
			bestsByExercise.set(key, bests);
		}
	};

	// Partition into prior (< fromMs) and in-window ([fromMs, toMs))
	const inWindow: { workout: PersonalRecordWorkout; startedAt: Date; dayKey: string }[] = [];
	for (const entry of sorted) {
		if (entry.startedAt.getTime() < fromMs) {
			applyWorkoutToBests(entry.workout, entry.startedAt);
			if (!options.priorTotals) {
				totalWorkouts += 1;
				totalVolumeKg += workoutVolumeKg(entry.workout);
				totalReps += workoutReps(entry.workout);
			}
		} else {
			inWindow.push({ ...entry, dayKey: dayKeyOf(entry.startedAt) });
		}
	}

	// Walk in-window workouts grouped by calendar day (chronological)
	const exerciseRows: PersonalRecordExerciseRow[] = [];

	let idx = 0;
	while (idx < inWindow.length) {
		const dayKey = inWindow[idx].dayKey;
		const dayWorkouts: typeof inWindow = [];
		while (idx < inWindow.length && inWindow[idx].dayKey === dayKey) {
			dayWorkouts.push(inWindow[idx]);
			idx++;
		}

		const dayCandidates = new Map<
			string,
			{
				achievedAt: string;
				itemsByType: Map<PersonalRecordType, PersonalRecordItem>;
			}
		>();
		// For metrics with no pre-day history, the first log on this day sets the baseline (advancing on
		// below-rounding gains until a visible medal is earned, then freezing so 100 -> 105 -> 110 reports prev 100).
		const firstDayBestsByExercise = new Map<string, ExerciseBests>();

		for (const { workout, startedAt } of dayWorkouts) {
			const at = startedAt.toISOString();

			// Lifetime milestones per workout
			const prevWorkouts = totalWorkouts;
			const prevVol = volumeInHomeUnit(totalVolumeKg);
			const prevReps = totalReps;

			totalWorkouts += 1;
			totalVolumeKg += workoutVolumeKg(workout);
			const nextVol = volumeInHomeUnit(totalVolumeKg);
			totalReps += workoutReps(workout);

			const wCross = workoutMilestoneThresholdsCrossed(prevWorkouts, totalWorkouts);
			if (wCross !== null) {
				const existing = milestonesCrossed.get('workouts');
				if (!existing || wCross > existing.threshold) {
					milestonesCrossed.set('workouts', { threshold: wCross, workoutId: workout.id, dayKey, achievedAt: at });
				}
			}
			const vCross = volumeMilestoneThresholdsCrossed(prevVol, nextVol);
			if (vCross !== null) {
				const existing = milestonesCrossed.get('volume');
				if (!existing || vCross > existing.threshold) {
					milestonesCrossed.set('volume', { threshold: vCross, workoutId: workout.id, dayKey, achievedAt: at });
				}
			}
			const rCross = repsMilestoneThresholdsCrossed(prevReps, totalReps);
			if (rCross !== null) {
				const existing = milestonesCrossed.get('reps');
				if (!existing || rCross > existing.threshold) {
					milestonesCrossed.set('reps', { threshold: rCross, workoutId: workout.id, dayKey, achievedAt: at });
				}
			}

			// Exercise PRs against pre-day bests (or first-day baseline if no pre-day history for that metric)
			for (const ex of workout.workoutExercises) {
				const metrics = evaluateExerciseMetrics(ex, workout.userBodyweight, assistanceIds);
				if (!metrics) continue;
				const key = exerciseKeyOf(ex);
				const preDayPrior = bestsByExercise.get(key);
				const distanceUnit = distanceUnitByKey.get(key) ?? 'KM';

				const recordItem = (item: PersonalRecordItem, rawValue: number) => {
					// A win smaller than the display rounding would show as "100 kg, prev 100 kg": not a record
					if (sameWhenShown(item, homeUnit, distanceUnit)) return;
					let entry = dayCandidates.get(key);
					if (!entry) {
						entry = { achievedAt: at, itemsByType: new Map() };
						dayCandidates.set(key, entry);
					}
					if (at > entry.achievedAt) entry.achievedAt = at;
					const existing = entry.itemsByType.get(item.type);
					const existingVal = existing ? rawValueOfItem(existing) : -Infinity;
					if (!existing || beats(rawValue, existingVal)) {
						entry.itemsByType.set(item.type, item);
					}
				};

				for (const candidate of metricCandidatesOf(metrics)) {
					const preDayEntry = preDayPrior?.[candidate.field];
					const firstDayBests = firstDayBestsByExercise.get(key);
					const effectivePrior = preDayEntry ?? firstDayBests?.[candidate.field];

					if (effectivePrior && beats(candidate.rawValue, effectivePrior.value)) {
						recordItem(candidate.buildItem(effectivePrior), candidate.rawValue);
					}

					const recordType = BEST_FIELD_TO_RECORD_TYPE[candidate.field];
					const hasVisibleMedalToday = dayCandidates.get(key)?.itemsByType.has(recordType) ?? false;
					if (!preDayEntry && !hasVisibleMedalToday) {
						const nextFirstDay = firstDayBests ?? {};
						nextFirstDay[candidate.field] = updateBest(nextFirstDay[candidate.field], candidate.rawValue, at, dayKey);
						firstDayBestsByExercise.set(key, nextFirstDay);
					}
				}
			}
		}

		// Emit combined rows for this day, and then advance running bests with all of today's workouts
		for (const [key, candidate] of dayCandidates) {
			const items = RECORD_TYPE_ORDER.flatMap((t) => {
				const found = candidate.itemsByType.get(t);
				return found ? [found] : [];
			});
			if (items.length === 0) continue;
			exerciseRows.push({
				kind: 'exercise',
				exerciseKey: key,
				exerciseName: latestNameByKey.get(key) ?? key.replace(/^(id|name):/, ''),
				distanceUnit: distanceUnitByKey.get(key) ?? 'KM',
				dayKey,
				achievedAt: candidate.achievedAt,
				headline: headlineForItems(items),
				items
			});
		}

		for (const { workout, startedAt } of dayWorkouts) {
			applyWorkoutToBests(workout, startedAt);
		}
	}

	const milestoneRows: PersonalRecordMilestoneRow[] = MILESTONE_ORDER.flatMap((type) => {
		const hit = milestonesCrossed.get(type);
		if (!hit) return [];
		return [
			{
				kind: 'milestone',
				milestoneType: type,
				threshold: hit.threshold,
				workoutId: hit.workoutId,
				dayKey: hit.dayKey,
				achievedAt: hit.achievedAt,
				headline: MILESTONE_HEADLINES[type]
			}
		];
	});

	const rows: PersonalRecordRow[] = [...exerciseRows, ...milestoneRows].sort((a, b) => {
		// Newest day first
		if (a.dayKey !== b.dayKey) return b.dayKey.localeCompare(a.dayKey);
		// Within the same day: exercise PR rows before milestones
		if (a.kind !== b.kind) return a.kind === 'exercise' ? -1 : 1;
		if (a.kind === 'exercise' && b.kind === 'exercise') {
			const aOrder = RECORD_TYPE_ORDER.indexOf(a.items[0].type);
			const bOrder = RECORD_TYPE_ORDER.indexOf(b.items[0].type);
			if (aOrder !== bOrder) return aOrder - bOrder;
			return a.exerciseName.localeCompare(b.exerciseName);
		}
		if (a.kind === 'milestone' && b.kind === 'milestone') {
			return MILESTONE_ORDER.indexOf(a.milestoneType) - MILESTONE_ORDER.indexOf(b.milestoneType);
		}
		return 0;
	});

	const totalRecords = rows.reduce((sum, row) => sum + (row.kind === 'exercise' ? row.items.length : 1), 0);
	return { rows, totalRecords };
}

/**
 * Builds per-exercise live baselines through `workoutDayKey` (strictly before `cutoff`) using the exact
 * same metric, rounding, and first-day rules as `computePersonalRecords`.
 */
export function buildExerciseLiveBaselines(input: {
	historyWorkouts: readonly PersonalRecordWorkout[];
	workoutDayKey: string;
	cutoff: Date;
	dayKeyOf: (date: Date) => string;
	homeWeightUnit: WeightUnit;
	assistanceWeightSetIds: ReadonlySet<string>;
	distanceUnitByKey?: ReadonlyMap<string, DistanceUnit>;
}): Map<
	string,
	{
		preDayBests: ExerciseBests;
		firstDayBests: ExerciseBests;
		throughTodayBests: ExerciseBests;
		savedTodayMedals: Partial<Record<PersonalRecordType, PersonalRecordItem>>;
	}
> {
	const homeUnit: WeightUnit = isLevelUnit(input.homeWeightUnit) ? 'KG' : input.homeWeightUnit;
	const cutoffMs = input.cutoff.getTime();
	const sorted = input.historyWorkouts
		.map((workout) => {
			const startedAt = new Date(workout.startedAt);
			return {
				workout,
				startedAt,
				dayKey: Number.isNaN(startedAt.getTime()) ? '' : input.dayKeyOf(startedAt)
			};
		})
		.filter(
			({ startedAt, dayKey }) =>
				!Number.isNaN(startedAt.getTime()) && startedAt.getTime() < cutoffMs && dayKey <= input.workoutDayKey
		)
		.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.workout.id.localeCompare(b.workout.id));

	const preDayByKey = new Map<string, ExerciseBests>();
	const firstDayByKey = new Map<string, ExerciseBests>();
	const throughTodayByKey = new Map<string, ExerciseBests>();
	const savedTodayByKey = new Map<string, Partial<Record<PersonalRecordType, PersonalRecordItem>>>();

	for (const { workout, startedAt, dayKey } of sorted) {
		const at = startedAt.toISOString();
		for (const ex of workout.workoutExercises) {
			const metrics = evaluateExerciseMetrics(ex, workout.userBodyweight, input.assistanceWeightSetIds);
			if (!metrics) continue;
			const key = exerciseKeyOf(ex);
			const distanceUnit = input.distanceUnitByKey?.get(key) ?? ex.exercise?.distanceUnit ?? 'KM';

			if (dayKey < input.workoutDayKey) {
				const preDay = preDayByKey.get(key) ?? {};
				applyMetricsToBests(preDay, metrics, at, dayKey);
				preDayByKey.set(key, preDay);
			} else {
				const preDay = preDayByKey.get(key);
				const savedToday = savedTodayByKey.get(key) ?? {};
				const firstDay = firstDayByKey.get(key) ?? {};

				for (const candidate of metricCandidatesOf(metrics)) {
					const preDayEntry = preDay?.[candidate.field];
					const effectivePrior = preDayEntry ?? firstDay[candidate.field];
					const recordType = BEST_FIELD_TO_RECORD_TYPE[candidate.field];

					if (effectivePrior && beats(candidate.rawValue, effectivePrior.value)) {
						const item = candidate.buildItem(effectivePrior);
						if (!sameWhenShown(item, homeUnit, distanceUnit)) {
							const existing = savedToday[recordType];
							const existingVal = existing ? rawValueOfItem(existing) : -Infinity;
							if (!existing || beats(candidate.rawValue, existingVal)) {
								savedToday[recordType] = item;
							}
						}
					}

					if (!preDayEntry && !savedToday[recordType]) {
						firstDay[candidate.field] = updateBest(firstDay[candidate.field], candidate.rawValue, at, dayKey);
					}
				}

				if (Object.keys(firstDay).length > 0) firstDayByKey.set(key, firstDay);
				if (Object.keys(savedToday).length > 0) savedTodayByKey.set(key, savedToday);
			}

			const throughToday = throughTodayByKey.get(key) ?? {};
			applyMetricsToBests(throughToday, metrics, at, dayKey);
			throughTodayByKey.set(key, throughToday);
		}
	}

	const result = new Map<
		string,
		{
			preDayBests: ExerciseBests;
			firstDayBests: ExerciseBests;
			throughTodayBests: ExerciseBests;
			savedTodayMedals: Partial<Record<PersonalRecordType, PersonalRecordItem>>;
		}
	>();
	for (const key of throughTodayByKey.keys()) {
		result.set(key, {
			preDayBests: preDayByKey.get(key) ?? {},
			firstDayBests: firstDayByKey.get(key) ?? {},
			throughTodayBests: throughTodayByKey.get(key) ?? {},
			savedTodayMedals: savedTodayByKey.get(key) ?? {}
		});
	}
	return result;
}

/**
 * Evaluates a live in-progress exercise's ticked, non-skipped sets against its server baseline.
 * Returns set-level medals mapped to the winning 0-based UI set index (first set wins ties) and
 * session-level medals for the exercise card header.
 */
export function evaluateLiveExerciseRecords(input: {
	exercise: PersonalRecordWorkoutExercise;
	userBodyweightKg: number;
	baseline: ExerciseLiveBaseline;
	homeWeightUnit: WeightUnit;
	assistanceWeightSetIds: ReadonlySet<string>;
}): LiveExerciseRecordResult {
	const setMedalsByIndex = new Map<number, PersonalRecordItem[]>();
	const sessionMedals: PersonalRecordItem[] = [];
	const allItems: PersonalRecordItem[] = [];

	const metrics = evaluateExerciseMetrics(input.exercise, input.userBodyweightKg, input.assistanceWeightSetIds);
	if (!metrics) return { setMedalsByIndex, sessionMedals, allItems };

	const homeUnit: WeightUnit = isLevelUnit(input.homeWeightUnit) ? 'KG' : input.homeWeightUnit;
	const { baseline } = input;
	const winningByType = new Map<PersonalRecordType, { item: PersonalRecordItem; setIndex: number | null }>();

	for (const candidate of metricCandidatesOf(metrics)) {
		const throughToday = baseline.throughTodayBests[candidate.field];
		// First-ever log of this metric sets the baseline and earns no medal
		if (!throughToday || !beats(candidate.rawValue, throughToday.value)) continue;

		const prior = baseline.preDayBests[candidate.field] ?? baseline.firstDayBests[candidate.field];
		if (!prior) continue;

		const item = candidate.buildItem(prior);
		// A gain below display rounding relative to the shown prior does not earn a medal
		if (sameWhenShown(item, homeUnit, baseline.distanceUnit)) continue;

		// If an earlier saved workout today already earned a visible medal for this metric,
		// only alert/award when the live workout visibly changes the displayed day winner.
		const savedToday = baseline.savedTodayMedals[item.type];
		if (savedToday) {
			const againstTodayWinner = candidate.buildItem({
				value: rawValueOfItem(savedToday),
				at: savedToday.prevAt,
				dayKey: savedToday.prevDayKey
			});
			if (sameWhenShown(againstTodayWinner, homeUnit, baseline.distanceUnit)) continue;
		}

		winningByType.set(item.type, { item, setIndex: candidate.setIndex });
	}

	for (const recordType of RECORD_TYPE_ORDER) {
		const win = winningByType.get(recordType);
		if (!win) continue;
		allItems.push(win.item);
		if (SESSION_LEVEL_RECORD_TYPES.includes(recordType) || win.setIndex === null) {
			sessionMedals.push(win.item);
		} else {
			const list = setMedalsByIndex.get(win.setIndex) ?? [];
			list.push(win.item);
			setMedalsByIndex.set(win.setIndex, list);
		}
	}

	return { setMedalsByIndex, sessionMedals, allItems };
}

function rawValueOfItem(item: PersonalRecordItem): number {
	switch (item.type) {
		case '1rm':
		case 'weight':
		case 'setVolume':
		case 'sessionVolume':
			return item.valueKg;
		case 'sessionReps':
			return item.value;
		case 'distance':
			return item.valueMeters;
		case 'duration':
			return item.valueSeconds;
	}
}

/** Formats a weight/volume number cleanly in `unit` (e.g. 1,280 kg, 102.5 kg) */
function formatMassValue(kg: number, unit: WeightUnit): string {
	const val = roundWeight(fromKg(kg, unit));
	return `${val.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unitLabel(unit)}`;
}

function formatSignedDeltaMass(newKg: number, prevKg: number, unit: WeightUnit): string {
	const rawDiff = roundWeight(fromKg(newKg, unit) - fromKg(prevKg, unit));
	const shown = Math.max(0.01, rawDiff);
	return `+${shown.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unitLabel(unit)}`;
}

/** Formats a single record item's display strings in the user's preferred unit */
export function formatPersonalRecordItem(
	item: PersonalRecordItem,
	homeWeightUnit: WeightUnit,
	distanceUnit: DistanceUnit,
	showTypePrefix: boolean
): { valueText: string; prevText: string; deltaText: string } {
	const unit: WeightUnit = isLevelUnit(homeWeightUnit) ? 'KG' : homeWeightUnit;
	const prefix = showTypePrefix ? `${RECORD_SHORT_LABELS[item.type]} ` : '';

	switch (item.type) {
		case '1rm':
		case 'weight':
		case 'sessionVolume':
			return {
				valueText: `${prefix}${formatMassValue(item.valueKg, unit)}`,
				prevText: formatMassValue(item.prevValueKg, unit),
				deltaText: formatSignedDeltaMass(item.valueKg, item.prevValueKg, unit)
			};
		case 'setVolume': {
			const totalStr = formatMassValue(item.valueKg, unit);
			const breakdown =
				!item.hasMiniSets && item.bodyweightFraction === null && item.setLoadKg > 0
					? ` (${formatMassValue(item.setLoadKg, unit)} × ${item.setReps})`
					: '';
			return {
				valueText: `${prefix}${totalStr}${breakdown}`,
				prevText: formatMassValue(item.prevValueKg, unit),
				deltaText: formatSignedDeltaMass(item.valueKg, item.prevValueKg, unit)
			};
		}
		case 'sessionReps': {
			const diff = Math.max(1, Math.round(item.value - item.prevValue));
			return {
				valueText: `${prefix}${item.value.toLocaleString('en-US')} reps`,
				prevText: `${item.prevValue.toLocaleString('en-US')} reps`,
				deltaText: `+${diff.toLocaleString('en-US')} ${diff === 1 ? 'rep' : 'reps'}`
			};
		}
		case 'distance': {
			const distLabel = distanceUnitLabel(distanceUnit);
			const newDist = roundDistance(fromMeters(item.valueMeters, distanceUnit));
			const prevDist = roundDistance(fromMeters(item.prevValueMeters, distanceUnit));
			const diff = Math.max(0.01, roundDistance(newDist - prevDist));
			return {
				valueText: `${prefix}${newDist.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${distLabel}`,
				prevText: `${prevDist.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${distLabel}`,
				deltaText: `+${diff.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${distLabel}`
			};
		}
		case 'duration': {
			const diff = Math.max(1, Math.round(item.valueSeconds - item.prevValueSeconds));
			return {
				valueText: `${prefix}${formatDuration(item.valueSeconds)}`,
				prevText: formatDuration(item.prevValueSeconds),
				deltaText: `+${formatDuration(diff)}`
			};
		}
	}
}

function ordinal(n: number): string {
	const mod100 = n % 100;
	if (mod100 >= 11 && mod100 <= 13) return `${n.toLocaleString('en-US')}th`;
	switch (n % 10) {
		case 1:
			return `${n.toLocaleString('en-US')}st`;
		case 2:
			return `${n.toLocaleString('en-US')}nd`;
		case 3:
			return `${n.toLocaleString('en-US')}rd`;
		default:
			return `${n.toLocaleString('en-US')}th`;
	}
}

export function compactThreshold(n: number): string {
	if (n >= 1_000_000) {
		const m = n / 1_000_000;
		return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
	}
	if (n >= 1_000) {
		const k = n / 1_000;
		return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
	}
	return n.toLocaleString('en-US');
}

export function formatMilestoneSummary(row: PersonalRecordMilestoneRow, homeWeightUnit: WeightUnit): string {
	const unit: WeightUnit = isLevelUnit(homeWeightUnit) ? 'KG' : homeWeightUnit;
	switch (row.milestoneType) {
		case 'workouts':
			return `${ordinal(row.threshold)} workout completed`;
		case 'volume':
			return `${compactThreshold(row.threshold)} ${unitLabel(unit)} total volume`;
		case 'reps':
			return `${compactThreshold(row.threshold)} total reps`;
	}
}

const SHORT_WEEKDAY_MONTH_DAY = new Intl.DateTimeFormat('en-US', {
	weekday: 'short',
	month: 'short',
	day: 'numeric'
});

const SHORT_MONTH_DAY = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric'
});

/** Parses a YYYY-MM-DD local day key into a local midday Date so formatting never shifts across midnight */
function dateFromDayKey(dayKey: string): Date {
	const [y, m, d] = dayKey.split('-').map(Number);
	return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

/** e.g. "Thu, Dec 3" */
export function formatRecordDay(dayKey: string): string {
	return SHORT_WEEKDAY_MONTH_DAY.format(dateFromDayKey(dayKey));
}

/** e.g. "Oct 12": the day of the exact time `prevAt` (ISO), in the phone's own local time */
export function formatPrevDate(prevAt: string): string {
	return SHORT_MONTH_DAY.format(new Date(prevAt));
}
