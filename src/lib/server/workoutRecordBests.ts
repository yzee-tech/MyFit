/**
 * Read-only server lookup of per-exercise personal record baselines and recent workouts for a live
 * in-progress workout. Resolves exercises strictly the same way `workouts.create` does (exact name
 * match in `Exercise`, including archived rows, never creating rows and never matching legacy
 * `exerciseId: null` rows).
 *
 * Checks `clientWorkoutSaved` account-wide independently of exercise-scoped history.
 */
import { prisma } from '$lib/prisma';
import {
	dayKeyInTimeZone,
	foldWorkoutsIntoBests,
	resolvePersonalRecordsDayKeyOf,
	walkExercisePersonalRecords,
	type ExerciseBests,
	type PersonalRecordsDay,
	type PersonalRecordWorkout
} from '$lib/utils/personalRecords';
import type { ResolvedServerExercise } from '$lib/utils/liveWorkoutRecords';
import type { WeightUnit } from '$lib/utils/prismaEnums';
import { isLevelUnit } from '$lib/utils/weightUnits';

const DAY_MS = 24 * 60 * 60 * 1000;

export type WorkoutRecordBestsInput = {
	userId: string;
	exerciseNames: string[];
	workoutStartedAt: Date;
	timeZone?: string;
	clientId?: string;
	dashboardFrom: Date;
	dashboardTo: Date;
	utcOffsetMinutes?: number;
	days?: PersonalRecordsDay[];
};

export type WorkoutRecordBestsOutput = {
	homeWeightUnit: WeightUnit;
	assistanceWeightSetIds: string[];
	workoutDayKey: string;
	serverNow: Date;
	clientWorkoutSaved: boolean;
	dashboardCutoffCovered: boolean;
	/** Array entries so arbitrary exercise names (e.g. "constructor") serialize safely */
	resolvedExercises: [string, ResolvedServerExercise][];
	profileInitialBests: [string, ExerciseBests][];
	dashboardInitialBests: [string, ExerciseBests][];
	recentWorkouts: PersonalRecordWorkout[];
};

export async function getWorkoutRecordBests(input: WorkoutRecordBestsInput): Promise<WorkoutRecordBestsOutput> {
	const serverNow = new Date();
	const queryUpperBound = new Date(Math.min(Math.max(+serverNow, +input.dashboardTo), +serverNow + DAY_MS));
	const dashboardCutoffCovered = +input.dashboardTo <= +queryUpperBound;

	const profileDayKeyOf = dayKeyInTimeZone(input.timeZone);
	const workoutDayKey = profileDayKeyOf(input.workoutStartedAt);
	const uniqueNames = [...new Set(input.exerciseNames.map((name) => name.trim()).filter(Boolean))];

	const [userSettings, assistanceWeightSets, matchedExercises, existingClientWorkout] = await Promise.all([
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
				}),
		input.clientId
			? prisma.workout.findFirst({ where: { id: input.clientId, userId: input.userId }, select: { id: true } })
			: Promise.resolve(null)
	]);

	const homeWeightUnit: WeightUnit = isLevelUnit(userSettings?.homeWeightUnit)
		? 'KG'
		: (userSettings?.homeWeightUnit ?? 'KG');
	const assistanceWeightSetIds = assistanceWeightSets.map((ws) => ws.id);
	const assistanceIdSet = new Set(assistanceWeightSetIds);
	const clientWorkoutSaved = existingClientWorkout !== null;

	const exerciseByName = new Map(matchedExercises.map((ex) => [ex.name, ex]));
	const resolvedExercises: [string, ResolvedServerExercise][] = uniqueNames.map((name) => {
		const matched = exerciseByName.get(name);
		if (!matched) {
			return [
				name,
				{
					exerciseId: null,
					name,
					bodyweightFraction: null,
					repsOnly: false,
					assisted: false,
					measure: 'Reps',
					distanceUnit: 'KM'
				}
			];
		}
		return [
			name,
			{
				exerciseId: matched.id,
				name: matched.name,
				bodyweightFraction: matched.bodyweightFraction,
				repsOnly: matched.repsOnly,
				assisted: matched.assisted,
				measure: matched.measure,
				distanceUnit: matched.distanceUnit ?? 'KM'
			}
		];
	});

	if (clientWorkoutSaved || matchedExercises.length === 0) {
		return {
			homeWeightUnit,
			assistanceWeightSetIds,
			workoutDayKey,
			serverNow,
			clientWorkoutSaved,
			dashboardCutoffCovered,
			resolvedExercises,
			profileInitialBests: [],
			dashboardInitialBests: [],
			recentWorkouts: []
		};
	}

	const matchedIds = matchedExercises.map((ex) => ex.id);
	const historyRows = await prisma.workoutExercise.findMany({
		where: {
			exerciseId: { in: matchedIds },
			workout: { userId: input.userId, startedAt: { lt: queryUpperBound } }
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

	// Group rows into lightweight workouts chronologically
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

	const allWorkouts = [...workoutsById.values()];
	const dashboardFromMs = input.dashboardFrom.getTime();
	const serverNowMs = serverNow.getTime();
	const dashboardFromDayKey = profileDayKeyOf(input.dashboardFrom);
	const minRecentDayKey = workoutDayKey < dashboardFromDayKey ? workoutDayKey : dashboardFromDayKey;

	// Any workout on or after the earliest relevant local day (draft's day or dashboardFrom's day)
	// stays in `recentWorkouts` so no local day is ever split between folded initialBests and recentWorkouts.
	const recentWorkouts: PersonalRecordWorkout[] = [];
	const profilePriorWorkouts: PersonalRecordWorkout[] = [];
	const dashboardPriorWorkouts: PersonalRecordWorkout[] = [];

	for (const workout of allWorkouts) {
		const startedAt = new Date(workout.startedAt);
		const ms = startedAt.getTime();
		if (Number.isNaN(ms)) continue;
		const isRecent = ms >= dashboardFromMs || profileDayKeyOf(startedAt) >= minRecentDayKey;
		if (isRecent) {
			recentWorkouts.push(workout);
		} else {
			if (ms < serverNowMs) profilePriorWorkouts.push(workout);
			if (ms < dashboardFromMs) dashboardPriorWorkouts.push(workout);
		}
	}

	const dashboardDayKeyOf = resolvePersonalRecordsDayKeyOf({
		days: input.days,
		utcOffsetMinutes: input.utcOffsetMinutes
	});
	const profileInitialBests = foldWorkoutsIntoBests(profilePriorWorkouts, profileDayKeyOf, assistanceIdSet);
	const dashboardInitialBests = foldWorkoutsIntoBests(dashboardPriorWorkouts, dashboardDayKeyOf, assistanceIdSet);

	return {
		homeWeightUnit,
		assistanceWeightSetIds,
		workoutDayKey,
		serverNow,
		clientWorkoutSaved,
		dashboardCutoffCovered,
		resolvedExercises,
		profileInitialBests: [...profileInitialBests.entries()],
		dashboardInitialBests: [...dashboardInitialBests.entries()],
		recentWorkouts
	};
}

/**
 * Counts how many Profile-eligible personal record items were actually won by a just-committed
 * workout, using the exact same `walkExercisePersonalRecords` rules as Profile.
 */
export async function countCommittedWorkoutRecords(
	userId: string,
	workoutId: string,
	timeZone: string | undefined
): Promise<number> {
	const cutoff = new Date();
	const [committed, userSettings, assistanceWeightSets] = await Promise.all([
		prisma.workout.findFirst({
			where: { id: workoutId, userId },
			select: {
				startedAt: true,
				workoutExercises: {
					select: { exerciseId: true, name: true }
				}
			}
		}),
		prisma.userSettings.findUnique({ where: { userId }, select: { homeWeightUnit: true } }),
		prisma.weightSet.findMany({ where: { userId, isAssistance: true }, select: { id: true } })
	]);
	if (!committed || committed.workoutExercises.length === 0 || committed.startedAt >= cutoff) return 0;

	const linkedIds = [
		...new Set(committed.workoutExercises.map((ex) => ex.exerciseId).filter((id): id is string => id !== null))
	];
	const unlinkedNames = [
		...new Set(committed.workoutExercises.filter((ex) => ex.exerciseId === null).map((ex) => ex.name))
	];
	const exerciseFilters = [
		...(linkedIds.length > 0 ? [{ exerciseId: { in: linkedIds } }] : []),
		...(unlinkedNames.length > 0 ? [{ exerciseId: null, name: { in: unlinkedNames } }] : [])
	];
	if (exerciseFilters.length === 0) return 0;

	const historyRows = await prisma.workoutExercise.findMany({
		where: {
			OR: exerciseFilters,
			workout: { userId, startedAt: { lt: cutoff } }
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

	const workoutsById = new Map<string, PersonalRecordWorkout>();
	for (const row of historyRows) {
		const id = row.workout.id;
		let workout = workoutsById.get(id);
		if (!workout) {
			workout = {
				id,
				startedAt: row.workout.startedAt,
				userBodyweight: row.workout.userBodyweight,
				workoutExercises: []
			};
			workoutsById.set(id, workout);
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

	const homeWeightUnit: WeightUnit = isLevelUnit(userSettings?.homeWeightUnit)
		? 'KG'
		: (userSettings?.homeWeightUnit ?? 'KG');
	const rows = walkExercisePersonalRecords(
		[...workoutsById.values()],
		{ from: new Date(0), to: cutoff },
		{
			homeWeightUnit,
			assistanceWeightSetIds: new Set(assistanceWeightSets.map((ws) => ws.id)),
			dayKeyOf: dayKeyInTimeZone(timeZone)
		}
	);
	let count = 0;
	for (const row of rows) {
		for (const item of row.items) {
			if (row.provenanceByType[item.type]?.workoutId === workoutId) count++;
		}
	}
	return count;
}
