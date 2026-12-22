/**
 * Pure save-parity conversion helper for live in-workout record evaluation.
 * Kept free of Svelte runes and `$app` imports so unit tests can import it directly.
 */
import { isCardioMeasure } from './measure';
import type { PersonalRecordSet, ExerciseLiveBaseline } from './personalRecords';
import type { DistanceUnit, WeightUnit } from './prismaEnums';
import { isLevelUnit } from './weightUnits';
import { convertExerciseDistances, convertExerciseLoads, type WorkoutExerciseInProgress } from './workoutUtils';

/**
 * Converts an in-progress exercise's ticked, non-skipped sets (and ticked mini-sets only) into the
 * canonical kg / metre representation saved by `buildWorkoutSaveData` + `workouts.create`.
 */
export function toLiveRecordExercise(
	ex: WorkoutExerciseInProgress,
	baseline: ExerciseLiveBaseline,
	fallbackMeasure?: { measure: 'Reps' | 'Time' | 'DistanceTime'; distanceUnit: DistanceUnit | null }
) {
	const measure = baseline.exerciseId !== null ? baseline.measure : (fallbackMeasure?.measure ?? 'Reps');
	const distanceUnit = baseline.exerciseId !== null ? baseline.distanceUnit : (fallbackMeasure?.distanceUnit ?? 'KM');
	const cardio = isCardioMeasure(measure);
	const levels = isLevelUnit(ex.weightUnit);

	const completedOnly = ex.sets
		.map((set, uiSetIndex) => ({
			...set,
			uiSetIndex,
			miniSets: cardio ? [] : set.miniSets.filter((ms) => ms.completed)
		}))
		.filter((set) => set.completed && !set.skipped);

	if (completedOnly.length === 0) return null;

	const inKg = convertExerciseLoads({ weightUnit: ex.weightUnit, sets: completedOnly }, 'toKg');
	const inCanonical = convertExerciseDistances(inKg, 'toMeters', distanceUnit);

	const sets: PersonalRecordSet[] = inCanonical.sets.map((set, idx) => {
		const uiSetIndex = completedOnly[idx].uiSetIndex;
		if (cardio) {
			return {
				reps: 0,
				load: levels ? (set.load ?? 0) : 0,
				RIR: 0,
				skipped: false,
				timeSeconds: set.timeSeconds ?? null,
				distanceMeters: measure === 'DistanceTime' ? (set.distance ?? null) : null,
				uiSetIndex,
				miniSets: []
			};
		}
		return {
			reps: set.reps ?? 0,
			load: set.load ?? 0,
			RIR: set.RIR ?? 0,
			skipped: false,
			timeSeconds: null,
			distanceMeters: null,
			uiSetIndex,
			miniSets: set.miniSets.map((ms) => ({
				reps: ms.reps ?? 0,
				load: ms.load ?? 0,
				RIR: ms.RIR ?? 0
			}))
		};
	});

	return {
		exerciseId: baseline.exerciseId,
		name: ex.name,
		weightUnit: (ex.weightUnit ?? 'KG') as WeightUnit,
		bodyweightFraction: baseline.exerciseId !== null ? baseline.bodyweightFraction : (ex.bodyweightFraction ?? null),
		weightSetId: ex.weightSetId ?? null,
		sets,
		exercise: {
			name: ex.name,
			repsOnly: baseline.repsOnly,
			assisted: baseline.assisted,
			distanceUnit
		}
	};
}
