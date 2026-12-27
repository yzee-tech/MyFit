/** The Profile's records: all of a user's history through `computePersonalRecords`, built into medals by `buildProfileRecords` */
import { prisma } from '$lib/prisma';
import { personalRecordExerciseSelect } from '$lib/server/personalRecordsSql';
import { measureOfSets } from '$lib/utils/measure';
import {
	computePersonalRecords,
	exerciseKeyOf,
	dayKeyInTimeZone,
	milestoneWalk,
	type PersonalRecordWorkoutExercise
} from '$lib/utils/personalRecords';
import { buildProfileRecords, type ProfileExerciseMeta } from '$lib/utils/profileRecords';
import { isLevelUnit } from '$lib/utils/weightUnits';

export async function fetchProfileRecords(userId: string, timeZone: string | undefined) {
	// One read of the user's workouts that have started by now: records, lifetime totals and milestones all come from
	// this one list, so they always agree. A workout dated after the server's clock (a phone set ahead) counts toward none
	const cutoff = new Date();
	const [workouts, userSettings, assistanceWeightSets] = await Promise.all([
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
		prisma.weightSet.findMany({ where: { userId, isAssistance: true }, select: { id: true } })
	]);

	const homeWeightUnit = isLevelUnit(userSettings?.homeWeightUnit) ? 'KG' : (userSettings?.homeWeightUnit ?? 'KG');

	// Name and group from the latest workout: a linked exercise as it is now, an unlinked row as it was saved
	const meta = new Map<string, ProfileExerciseMeta>();
	for (const workout of workouts) {
		for (const ex of workout.workoutExercises) {
			const linked = ex.exercise;
			const key = exerciseKeyOf(ex as PersonalRecordWorkoutExercise);
			// An unlinked row is measured by its own sets; a row with none done says nothing, so it keeps what an
			// earlier workout showed
			const measure =
				linked?.measure ??
				(ex.sets.some((set) => !set.skipped)
					? measureOfSets(ex.sets)
					: (meta.get(key)?.measure ?? measureOfSets(ex.sets)));
			meta.set(key, {
				exerciseId: ex.exerciseId,
				name: linked?.name ?? ex.name,
				archived: linked?.archived ?? false,
				targetMuscleGroup: linked?.targetMuscleGroup ?? ex.targetMuscleGroup,
				customMuscleGroup: linked ? linked.customMuscleGroup : ex.customMuscleGroup,
				measure
			});
		}
	}

	const result = computePersonalRecords(
		workouts,
		{ from: new Date(0), to: cutoff },
		{
			homeWeightUnit,
			assistanceWeightSetIds: new Set(assistanceWeightSets.map((ws) => ws.id)),
			dayKeyOf: dayKeyInTimeZone(timeZone)
		}
	);
	const { totals, latestEarned } = milestoneWalk(workouts, homeWeightUnit);

	return buildProfileRecords({
		rows: result.rows,
		meta,
		totals,
		homeWeightUnit,
		latestMilestones: latestEarned
	});
}
