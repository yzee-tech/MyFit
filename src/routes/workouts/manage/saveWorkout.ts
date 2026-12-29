/**
 * Saving the workout in workoutRunes: shared by the finish page and the "Save your changes?" question
 * asked when leaving an edit of a past workout.
 */
import { trpc } from '$lib/trpc/client';
import type { RouterInputs } from '$lib/trpc/router';
import { browserTimeZone } from '$lib/utils/workoutUtils';
import { projectExerciseForSave } from '$lib/utils/workoutSaveProjection';
import { toast } from 'svelte-sonner';
import { workoutRunes } from './workoutRunes.svelte';

export type WorkoutSaveData = RouterInputs['workouts']['create'];

/**
 * The workout as the server takes it, loads in kg, distances in metres and skipped sets as zeros. A
 * cardio set carries its time and distance; its reps, weight and RIR are 0 (the level stays on a
 * machine with levels), so everything that reads those keeps working. Nothing (and a toast) without a
 * bodyweight; throws if a set is missing a number.
 */
export function buildWorkoutSaveData(): WorkoutSaveData | undefined {
	if (workoutRunes.workoutData === null || workoutRunes.workoutExercises === null) return;
	const projected = workoutRunes.workoutExercises.map((ex, idx) =>
		projectExerciseForSave(ex, workoutRunes.measureOf(ex.name), idx, 'save')
	);

	if (typeof workoutRunes.workoutData?.userBodyweight !== 'number') {
		toast.error('Invalid user bodyweight at start page');
		return;
	}
	const userBodyweight = workoutRunes.workoutData.userBodyweight;

	return {
		timeZone: browserTimeZone(),
		workoutData: {
			startedAt: workoutRunes.workoutData.startedAt,
			// A new workout ends at its last ticked set (none: when it's saved). An edit sends its own
			endedAt: workoutRunes.lastActivityAt ?? undefined,
			workoutOfMesocycle: workoutRunes.workoutData.workoutOfMesocycle,
			routineName: workoutRunes.workoutData.routineName ?? null,
			userBodyweight,
			note: workoutRunes.workoutData.note ?? undefined,
			countsForProgression: workoutRunes.workoutData.countsForProgression ?? true
		},
		workoutExercises: projected.map((p) => p.exercise),
		workoutExercisesSets: projected.map((p) => p.sets),
		workoutExercisesMiniSets: projected.map((p) => p.miniSets)
	};
}

/** Saves the past workout being edited (built from workoutRunes if not given); its message */
export async function saveWorkoutEdits(saveData = buildWorkoutSaveData()): Promise<string> {
	if (workoutRunes.editingWorkoutId === null) throw new Error('No past workout is being edited');
	if (saveData === undefined) throw new Error('Nothing to save');
	const { message } = await trpc().workouts.editById.mutate({
		id: workoutRunes.editingWorkoutId,
		endedAt: workoutRunes.workoutData?.endedAt as Date | string,
		data: saveData
	});
	return message;
}
