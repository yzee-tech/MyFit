/**
 * Shared projection from an in-progress draft exercise into the canonical kg / metre representation
 * used by both Save (`buildWorkoutSaveData`) and live personal record evaluation (`preview` mode).
 *
 * Kept free of Svelte runes and `$app` imports so unit tests can import it directly.
 */
import { isCardioMeasure } from './measure';
import type { DistanceUnit, ExerciseMeasure } from './prismaEnums';
import { isLevelUnit } from './weightUnits';
import { convertExerciseDistances, convertExerciseLoads, type WorkoutExerciseInProgress } from './workoutUtils';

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
				if (rawSet.timeSeconds === undefined) return;
				if (measure === 'DistanceTime' && rawSet.distance === undefined) return;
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
			if (rawSet.reps === undefined || rawSet.load === undefined || rawSet.RIR === undefined) return;
			const miniSets = rawSet.miniSets.flatMap((ms) => {
				if (!ms.completed) return [];
				if (ms.reps === undefined || ms.load === undefined || ms.RIR === undefined) return [];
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
