/** The Profile's records: all of a user's history through `computePersonalRecords`, built into medals by `buildProfileRecords` */
import { prisma } from '$lib/prisma';
import { fetchPriorLifetimeTotals, personalRecordExerciseSelect } from '$lib/server/personalRecordsSql';
import { measureOfSets } from '$lib/utils/measure';
import {
	computePersonalRecords,
	exerciseKeyOf,
	milestoneWorkoutIds,
	type PersonalRecordWorkoutExercise
} from '$lib/utils/personalRecords';
import { buildProfileRecords, type ProfileExerciseMeta } from '$lib/utils/profileRecords';
import { isLevelUnit } from '$lib/utils/weightUnits';

export async function fetchProfileRecords(userId: string, utcOffsetMinutes: number | undefined) {
	// One cutoff for the history and the totals, so a workout started after it is in neither. The two reads are not one
	// snapshot: a backdated workout saved, or one edited, between them can still show in one and not the other
	const cutoff = new Date();
	const [workouts, userSettings, assistanceWeightSets, totals] = await Promise.all([
		prisma.workout.findMany({
			where: { userId, startedAt: { lt: cutoff } },
			orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
			select: {
				id: true,
				startedAt: true,
				userBodyweight: true,
				workoutExercises: {
					select: {
						...personalRecordExerciseSelect,
						targetMuscleGroup: true,
						customMuscleGroup: true,
						exercise: {
							select: {
								...personalRecordExerciseSelect.exercise.select,
								archived: true,
								targetMuscleGroup: true,
								customMuscleGroup: true,
								measure: true
							}
						}
					}
				}
			}
		}),
		prisma.userSettings.findUnique({ where: { userId }, select: { homeWeightUnit: true } }),
		prisma.weightSet.findMany({ where: { userId, isAssistance: true }, select: { id: true } }),
		fetchPriorLifetimeTotals(userId, cutoff)
	]);

	const homeWeightUnit = isLevelUnit(userSettings?.homeWeightUnit) ? 'KG' : (userSettings?.homeWeightUnit ?? 'KG');

	// Name and group from the latest workout: a linked exercise as it is now, an unlinked row as it was saved
	const meta = new Map<string, ProfileExerciseMeta>();
	for (const workout of workouts) {
		for (const ex of workout.workoutExercises) {
			const linked = ex.exercise;
			meta.set(exerciseKeyOf(ex as PersonalRecordWorkoutExercise), {
				exerciseId: ex.exerciseId,
				name: linked?.name ?? ex.name,
				archived: linked?.archived ?? false,
				targetMuscleGroup: linked?.targetMuscleGroup ?? ex.targetMuscleGroup,
				customMuscleGroup: linked ? linked.customMuscleGroup : ex.customMuscleGroup,
				measure: linked?.measure ?? measureOfSets(ex.sets)
			});
		}
	}

	const result = computePersonalRecords(
		workouts,
		{ from: new Date(0), to: cutoff },
		{
			homeWeightUnit,
			assistanceWeightSetIds: new Set(assistanceWeightSets.map((ws) => ws.id)),
			utcOffsetMinutes: utcOffsetMinutes ?? 0
		}
	);

	return buildProfileRecords({
		rows: result.rows,
		meta,
		totals,
		homeWeightUnit,
		milestoneWorkoutIds: milestoneWorkoutIds(workouts, homeWeightUnit)
	});
}
