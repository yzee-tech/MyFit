/**
 * Shared projection from an in-progress draft exercise into the canonical kg / metre representation
 * used by both Save (`buildWorkoutSaveData`) and live personal record evaluation (`preview` mode).
 *
 * Kept free of Svelte runes and `$app` imports so unit tests can import it directly.
 */
import { isValidDistanceMeters, isValidTimeSeconds } from './distanceUnits';
import { isCardioMeasure } from './measure';
import type { DistanceUnit, ExerciseMeasure } from './prismaEnums';
import { isLevelUnit } from './weightUnits';
import { convertExerciseDistances, convertExerciseLoads, type WorkoutExerciseInProgress } from './workoutUtils';

export const INT4_MIN = -2_147_483_648;
export const INT4_MAX = 2_147_483_647;

/** Shared Postgres INT4 integer check used by set entry, live preview, projection, and Save */
export function isValidInt4(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= INT4_MIN && value <= INT4_MAX;
}

export type DraftExerciseMeasureInfo = {
	measure: ExerciseMeasure;
	distanceUnit: DistanceUnit | null;
};

type SaveProjectedSetBase = Omit<
	WorkoutExerciseInProgress['sets'][number],
	'completed' | 'chosen' | 'suggested' | 'hintBase' | 'timeSeconds' | 'distance' | 'miniSets'
>;

export type SaveProjectedSet = SaveProjectedSetBase & {
	reps: number;
	load: number;
	RIR: number;
	timeSeconds?: number;
	distanceMeters?: number | null;
	setIndex: number;
};

export type SaveProjectedMiniSet = Omit<
	WorkoutExerciseInProgress['sets'][number]['miniSets'][number],
	'completed' | 'chosen' | 'suggested'
> & {
	reps: number;
	load: number;
	RIR: number;
	miniSetIndex: number;
};

export type SaveProjectedExercise = Omit<WorkoutExerciseInProgress, 'sets'> & {
	exerciseIndex: number;
};

export type PreviewProjectedSet = {
	reps: number;
	load: number;
	RIR: number;
	skipped: false;
	timeSeconds: number | null;
	distanceMeters: number | null;
	uiSetIndex: number;
	miniSets: { reps: number; load: number; RIR: number }[];
};

export type ProjectedExerciseForSave = {
	exercise: SaveProjectedExercise;
	sets: SaveProjectedSet[];
	miniSets: SaveProjectedMiniSet[][];
};

export type ProjectedExerciseForPreview = {
	sets: PreviewProjectedSet[];
};

export function projectExerciseForSave(
	ex: WorkoutExerciseInProgress,
	measureInfo: DraftExerciseMeasureInfo,
	exerciseIndex: number,
	mode: 'save'
): ProjectedExerciseForSave;
export function projectExerciseForSave(
	ex: WorkoutExerciseInProgress,
	measureInfo: DraftExerciseMeasureInfo,
	exerciseIndex: number,
	mode: 'preview'
): ProjectedExerciseForPreview;
export function projectExerciseForSave(
	ex: WorkoutExerciseInProgress,
	measureInfo: DraftExerciseMeasureInfo,
	exerciseIndex: number,
	mode: 'save' | 'preview'
): ProjectedExerciseForSave | ProjectedExerciseForPreview {
	const measure = measureInfo.measure;
	const cardio = isCardioMeasure(measure);
	const levels = isLevelUnit(ex.weightUnit);

	// Weights are entered in each exercise's unit and saved in kg; distances likewise, saved in metres
	const inCanonical = convertExerciseDistances(convertExerciseLoads(ex, 'toKg'), 'toMeters', measureInfo.distanceUnit);

	if (mode === 'preview') {
		const previewSets: PreviewProjectedSet[] = [];
		inCanonical.sets.forEach((rawSet, uiSetIndex) => {
			if (!rawSet.completed || rawSet.skipped) return;
			if (cardio) {
				if (!isValidTimeSeconds(rawSet.timeSeconds)) return;
				if (measure === 'DistanceTime' && !isValidDistanceMeters(rawSet.distance)) return;
				if (levels && (typeof rawSet.load !== 'number' || !Number.isFinite(rawSet.load))) return;
				previewSets.push({
					reps: 0,
					load: levels ? (rawSet.load ?? 0) : 0,
					RIR: 0,
					skipped: false,
					timeSeconds: rawSet.timeSeconds,
					distanceMeters: measure === 'DistanceTime' ? (rawSet.distance ?? null) : null,
					uiSetIndex,
					miniSets: []
				});
				return;
			}
			if (
				!isValidInt4(rawSet.reps) ||
				!isValidInt4(rawSet.RIR) ||
				typeof rawSet.load !== 'number' ||
				!Number.isFinite(rawSet.load)
			) {
				return;
			}
			const miniSets = rawSet.miniSets.flatMap((ms) => {
				if (!ms.completed) return [];
				if (!isValidInt4(ms.reps) || !isValidInt4(ms.RIR) || typeof ms.load !== 'number' || !Number.isFinite(ms.load)) {
					return [];
				}
				return [{ reps: ms.reps, load: ms.load, RIR: ms.RIR }];
			});
			previewSets.push({
				reps: rawSet.reps,
				load: rawSet.load,
				RIR: rawSet.RIR,
				skipped: false,
				timeSeconds: null,
				distanceMeters: null,
				uiSetIndex,
				miniSets
			});
		});
		return { sets: previewSets };
	}

	const rawSetsWithMiniSets = inCanonical.sets.map((_set, idx) => {
		// Ticks and which boxes were typed are for the workout screen only: the set schema is strict
		const { completed, chosen, suggested, hintBase, timeSeconds, distance, ...set } = _set;
		if (set.skipped) [set.reps, set.load, set.RIR] = [0, 0, 0];
		if (cardio && !set.skipped) {
			set.reps = 0;
			set.RIR = 0;
			if (!levels) set.load = 0;
		}
		// A skipped cardio set keeps no numbers, like a skipped lift; an interval never has mini-sets
		if (cardio) set.miniSets = [];
		const cardioFields = cardio && !set.skipped ? { timeSeconds, distanceMeters: distance ?? null } : {};
		if (cardio && !set.skipped) {
			if (timeSeconds === undefined) throw new Error('Time is undefined');
			if (measure === 'DistanceTime' && distance === undefined) throw new Error('Distance is undefined');
		}
		return { ...set, ...cardioFields, setIndex: idx };
	});

	const { sets: _unusedSets, ...exerciseRest } = inCanonical;
	const exercise: SaveProjectedExercise = { ...exerciseRest, exerciseIndex };

	const sets: SaveProjectedSet[] = rawSetsWithMiniSets.map((set) => {
		const { miniSets: _miniSets, ...rest } = set;
		if (rest.reps === undefined || rest.load === undefined || rest.RIR === undefined) {
			throw new Error('Rep, Load, or RIR is undefined');
		}
		if (!rest.skipped && !cardio) {
			if (!isValidInt4(rest.reps)) {
				throw new Error(`${ex.name}, set ${rest.setIndex + 1}: reps must be a whole number`);
			}
			if (!isValidInt4(rest.RIR)) {
				throw new Error(`${ex.name}, set ${rest.setIndex + 1}: RIR must be a whole number`);
			}
			if (!Number.isFinite(rest.load)) {
				throw new Error(`${ex.name}, set ${rest.setIndex + 1}: load must be a valid number`);
			}
		}
		return {
			...rest,
			reps: rest.reps as number,
			load: rest.load as number,
			RIR: rest.RIR as number
		};
	});

	const miniSets: SaveProjectedMiniSet[][] = rawSetsWithMiniSets.map((set, setIndex) =>
		set.miniSets.map((_miniSet, miniSetIndex) => {
			const { completed, chosen, suggested, ...miniSet } = _miniSet;
			if (inCanonical.sets[setIndex].skipped) [miniSet.reps, miniSet.load, miniSet.RIR] = [0, 0, 0];
			if (miniSet.reps === undefined || miniSet.load === undefined || miniSet.RIR === undefined) {
				throw new Error('Rep, Load, or RIR is undefined');
			}
			if (!inCanonical.sets[setIndex].skipped) {
				if (!isValidInt4(miniSet.reps)) {
					throw new Error(`${ex.name}, set ${setIndex + 1} mini-set ${miniSetIndex + 1}: reps must be a whole number`);
				}
				if (!isValidInt4(miniSet.RIR)) {
					throw new Error(`${ex.name}, set ${setIndex + 1} mini-set ${miniSetIndex + 1}: RIR must be a whole number`);
				}
				if (!Number.isFinite(miniSet.load)) {
					throw new Error(`${ex.name}, set ${setIndex + 1} mini-set ${miniSetIndex + 1}: load must be a valid number`);
				}
			}
			return {
				...miniSet,
				reps: miniSet.reps as number,
				load: miniSet.load as number,
				RIR: miniSet.RIR as number,
				miniSetIndex
			};
		})
	);

	return { exercise, sets, miniSets };
}

/**
 * Returns true when any ticked draft set (or any mini-set inside a ticked strength set that is
 * ticked or has entered values) would fail local Save validation. Used to suppress live and Finish
 * record claims for unsaveable mixed drafts without blocking Save.
 */
export function hasInvalidTickedDraftSet(
	exercises: readonly WorkoutExerciseInProgress[],
	measureOf: (name: string) => DraftExerciseMeasureInfo
): boolean {
	for (const ex of exercises) {
		const measureInfo = measureOf(ex.name);
		const measure = measureInfo.measure;
		const cardio = isCardioMeasure(measure);
		const levels = isLevelUnit(ex.weightUnit);
		const inCanonical = convertExerciseDistances(
			convertExerciseLoads(ex, 'toKg'),
			'toMeters',
			measureInfo.distanceUnit
		);

		for (const rawSet of inCanonical.sets) {
			if (!rawSet.completed || rawSet.skipped) continue;
			if (cardio) {
				if (!isValidTimeSeconds(rawSet.timeSeconds)) return true;
				if (measure === 'DistanceTime' && !isValidDistanceMeters(rawSet.distance)) return true;
				if (levels && (typeof rawSet.load !== 'number' || !Number.isFinite(rawSet.load))) return true;
				continue;
			}
			if (
				!isValidInt4(rawSet.reps) ||
				!isValidInt4(rawSet.RIR) ||
				typeof rawSet.load !== 'number' ||
				!Number.isFinite(rawSet.load)
			) {
				return true;
			}
			for (const ms of rawSet.miniSets) {
				if (ms.completed || ms.reps !== undefined || ms.RIR !== undefined || ms.load !== undefined) {
					if (
						!isValidInt4(ms.reps) ||
						!isValidInt4(ms.RIR) ||
						typeof ms.load !== 'number' ||
						!Number.isFinite(ms.load)
					) {
						return true;
					}
				}
			}
		}
	}
	return false;
}
