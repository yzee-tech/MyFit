/**
 * Read-only server lookup of per-exercise personal record baselines for a live in-progress workout.
 * Resolves exercises strictly the same way `workouts.create` does (exact name match in `Exercise`,
 * including archived rows, never creating rows and never matching legacy `exerciseId: null` rows).
 */
import { prisma } from '$lib/prisma';
import {
	buildExerciseLiveBaselines,
	dayKeyInTimeZone,
	type ExerciseLiveBaseline,
	type PersonalRecordWorkout
} from '$lib/utils/personalRecords';
import type { DistanceUnit, WeightUnit } from '$lib/utils/prismaEnums';
import { isLevelUnit } from '$lib/utils/weightUnits';

export type WorkoutRecordBestsInput = {
	userId: string;
	exerciseNames: string[];
	workoutStartedAt: Date;
	timeZone?: string;
};

export type WorkoutRecordBestsOutput = {
	homeWeightUnit: WeightUnit;
	assistanceWeightSetIds: string[];
	workoutDayKey: string;
	/** Array of `[exerciseName, baseline]` entries so arbitrary names (e.g. "constructor") serialize safely */
	baselines: [string, ExerciseLiveBaseline][];
};

export async function getWorkoutRecordBests(input: WorkoutRecordBestsInput): Promise<WorkoutRecordBestsOutput> {
	const cutoff = new Date();
	const dayKeyOf = dayKeyInTimeZone(input.timeZone);
	const workoutDayKey = dayKeyOf(input.workoutStartedAt);
	const uniqueNames = [...new Set(input.exerciseNames.map((name) => name.trim()).filter(Boolean))];

	const [userSettings, assistanceWeightSets, matchedExercises] = await Promise.all([
		prisma.userSettings.findUnique({ where: { userId: input.userId }, select: { homeWeightUnit: true } }),
		prisma.weightSet.findMany({ where: { userId: input.userId, isAssistance: true }, select: { id: true } }),
		uniqueNames.length === 0
			? Promise.resolve([])
			: prisma.exercise.findMany({
					where: { userId: input.userId, name: { in: uniqueNames } },
					select: {
						id: true,
						name: true,
						bodyweightFraction: true,
						repsOnly: true,
						assisted: true,
						measure: true,
						distanceUnit: true
					}
				})
	]);

	const homeWeightUnit: WeightUnit = isLevelUnit(userSettings?.homeWeightUnit)
		? 'KG'
		: (userSettings?.homeWeightUnit ?? 'KG');
	const assistanceWeightSetIds = assistanceWeightSets.map((ws) => ws.id);
	const assistanceIdSet = new Set(assistanceWeightSetIds);

	const exerciseByName = new Map(matchedExercises.map((ex) => [ex.name, ex]));
	const matchedIds = matchedExercises.map((ex) => ex.id);

	const historyRows =
		matchedIds.length === 0
			? []
			: await prisma.workoutExercise.findMany({
					where: {
						exerciseId: { in: matchedIds },
						workout: { userId: input.userId, startedAt: { lt: cutoff } }
					},
					orderBy: [{ workout: { startedAt: 'asc' } }, { workoutId: 'asc' }, { exerciseIndex: 'asc' }],
					select: {
						exerciseId: true,
						name: true,
						weightUnit: true,
						bodyweightFraction: true,
						weightSetId: true,
						workout: {
							select: {
								id: true,
								startedAt: true,
								userBodyweight: true
							}
						},
						sets: {
							orderBy: { setIndex: 'asc' },
							select: {
								reps: true,
								load: true,
								RIR: true,
								skipped: true,
								timeSeconds: true,
								distanceMeters: true,
								miniSets: {
									orderBy: { miniSetIndex: 'asc' },
									select: { reps: true, load: true, RIR: true }
								}
							}
						},
						exercise: {
							select: {
								name: true,
								repsOnly: true,
								assisted: true,
								distanceUnit: true
							}
						}
					}
				});

	// Group rows into lightweight workouts so buildExerciseLiveBaselines walks them chronologically
	const workoutsById = new Map<string, PersonalRecordWorkout>();
	for (const row of historyRows) {
		const workoutId = row.workout.id;
		let workout = workoutsById.get(workoutId);
		if (!workout) {
			workout = {
				id: workoutId,
				startedAt: row.workout.startedAt,
				userBodyweight: row.workout.userBodyweight,
				workoutExercises: []
			};
			workoutsById.set(workoutId, workout);
		}
		workout.workoutExercises.push({
			exerciseId: row.exerciseId,
			name: row.name,
			weightUnit: row.weightUnit,
			bodyweightFraction: row.bodyweightFraction,
			weightSetId: row.weightSetId,
			sets: row.sets,
			exercise: row.exercise
		});
	}

	const distanceUnitByKey = new Map<string, DistanceUnit>();
	for (const ex of matchedExercises) {
		if (ex.distanceUnit) distanceUnitByKey.set(`id:${ex.id}`, ex.distanceUnit);
	}

	const computed = buildExerciseLiveBaselines({
		historyWorkouts: [...workoutsById.values()],
		workoutDayKey,
		cutoff,
		dayKeyOf,
		homeWeightUnit,
		assistanceWeightSetIds: assistanceIdSet,
		distanceUnitByKey
	});

	const baselines: [string, ExerciseLiveBaseline][] = uniqueNames.map((name) => {
		const matched = exerciseByName.get(name);
		if (!matched) {
			return [
				name,
				{
					exerciseId: null,
					bodyweightFraction: null,
					repsOnly: false,
					assisted: false,
					measure: 'Reps',
					distanceUnit: 'KM',
					preDayBests: {},
					firstDayBests: {},
					throughTodayBests: {},
					savedTodayMedals: {}
				}
			];
		}
		const found = computed.get(`id:${matched.id}`);
		return [
			name,
			{
				exerciseId: matched.id,
				bodyweightFraction: matched.bodyweightFraction,
				repsOnly: matched.repsOnly,
				assisted: matched.assisted,
				measure: matched.measure,
				distanceUnit: matched.distanceUnit ?? 'KM',
				preDayBests: found?.preDayBests ?? {},
				firstDayBests: found?.firstDayBests ?? {},
				throughTodayBests: found?.throughTodayBests ?? {},
				savedTodayMedals: found?.savedTodayMedals ?? {}
			}
		];
	});

	return {
		homeWeightUnit,
		assistanceWeightSetIds,
		workoutDayKey,
		baselines
	};
}
