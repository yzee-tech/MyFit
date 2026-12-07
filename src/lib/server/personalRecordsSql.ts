/**
 * Pre-window (`startedAt < before`) lifetime totals (workouts, volume in kg, reps) for `stats.personalRecords`,
 * plus scoped prior exercise history loading.
 *
 * IMPORTANT: Keep the SQL volume and reps formulas in exact lockstep with:
 *   - `getSetVolume` and `getExerciseVolume` in `$lib/utils/workoutUtils.ts`
 *   - `workoutReps` and `workoutVolumeKg` in `$lib/utils/personalRecords.ts`
 */
import { prisma } from '$lib/prisma';
import {
	collectPersonalRecordExerciseScope,
	type PersonalRecordExerciseScope,
	type PersonalRecordWorkout,
	type PersonalRecordWorkoutExercise,
	type PriorLifetimeTotals
} from '$lib/utils/personalRecords';
import type { Prisma } from '@prisma/client';

type TotalsRow = {
	workouts: number;
	volumeKg: number;
	reps: number;
};

type WindowScopeRow = {
	workoutId: string;
	workoutExerciseId: string | null;
	exerciseId: string | null;
	name: string | null;
};

/**
 * Single-round-trip check of `[from, to)` workouts and their exercise keys (replaces the old `workout.count`
 * pre-check with the same single round-trip, allowing the full window read, scoped prior history read, prior SQL
 * totals, user settings, and assistance weight sets to run concurrently in one `Promise.all`).
 * Returns `null` when `[from, to)` has zero workouts.
 */
export async function fetchWindowExerciseScope(
	userId: string,
	from: Date,
	to: Date
): Promise<PersonalRecordExerciseScope | null> {
	const rows = await prisma.$queryRaw<WindowScopeRow[]>`
		SELECT
			w.id AS "workoutId",
			we.id AS "workoutExerciseId",
			we."exerciseId" AS "exerciseId",
			we.name AS name
		FROM "Workout" w
		LEFT JOIN "WorkoutExercise" we ON we."workoutId" = w.id
		WHERE w."userId" = ${userId}
		  AND w."startedAt" >= ${from}
		  AND w."startedAt" < ${to}
	`;
	if (rows.length === 0) return null;

	const workoutExercises: Pick<PersonalRecordWorkoutExercise, 'exerciseId' | 'name' | 'exercise'>[] = [];
	for (const r of rows) {
		if (r.workoutExerciseId !== null && r.name !== null) {
			workoutExercises.push({ exerciseId: r.exerciseId, name: r.name, exercise: null });
		}
	}
	return collectPersonalRecordExerciseScope([{ workoutExercises }]);
}

/**
 * Computes lifetime workout count, total volume in kg, and total reps across all workouts for `userId`
 * strictly before `before` (`startedAt < before`):
 * - Empty workouts still count in `workouts` (0 volume, 0 reps).
 * - `skipped = true` sets and all of their `miniSets` are excluded from both volume and reps.
 * - `weightUnit = 'LEVEL'` contributes 0 to `volumeKg`, while its non-skipped reps still count in `reps`.
 * - Each main set and each mini-set clamps negative effective work (`load + bodyweightFraction * userBodyweight < 0`)
 *   to `0` individually via `GREATEST(0, ...)` before summing, matching `getSetVolume`.
 */
export async function fetchPriorLifetimeTotals(userId: string, before: Date): Promise<PriorLifetimeTotals> {
	const rows = await prisma.$queryRaw<TotalsRow[]>`
		WITH prior_workouts AS (
			SELECT w.id, w."userBodyweight"
			FROM "Workout" w
			WHERE w."userId" = ${userId}
			  AND w."startedAt" < ${before}
		),
		work_parts AS (
			SELECT
				s.reps::float8 AS reps,
				CASE
					WHEN we."weightUnit"::text = 'LEVEL' THEN 0::float8
					ELSE GREATEST(
						0::float8,
						s.reps::float8 * (s.load + COALESCE(we."bodyweightFraction", 0::float8) * pw."userBodyweight")
					)
				END AS vol_kg
			FROM prior_workouts pw
			JOIN "WorkoutExercise" we ON we."workoutId" = pw.id
			JOIN "WorkoutExerciseSet" s ON s."workoutExerciseId" = we.id
			WHERE s.skipped = false
			UNION ALL
			SELECT
				ms.reps::float8 AS reps,
				CASE
					WHEN we."weightUnit"::text = 'LEVEL' THEN 0::float8
					ELSE GREATEST(
						0::float8,
						ms.reps::float8 * (ms.load + COALESCE(we."bodyweightFraction", 0::float8) * pw."userBodyweight")
					)
				END AS vol_kg
			FROM prior_workouts pw
			JOIN "WorkoutExercise" we ON we."workoutId" = pw.id
			JOIN "WorkoutExerciseSet" s ON s."workoutExerciseId" = we.id
			JOIN "WorkoutExerciseMiniSet" ms ON ms."workoutExerciseSetId" = s.id
			WHERE s.skipped = false
		)
		SELECT
			(SELECT COUNT(*)::int FROM prior_workouts) AS workouts,
			COALESCE(SUM(wp.vol_kg), 0::float8)::float8 AS "volumeKg",
			COALESCE(SUM(wp.reps), 0::float8)::float8 AS reps
		FROM work_parts wp
	`;

	const row = rows[0];
	return {
		workouts: Number(row?.workouts ?? 0),
		volumeKg: Number(row?.volumeKg ?? 0),
		reps: Number(row?.reps ?? 0)
	};
}

export const personalRecordExerciseSelect = {
	exerciseId: true,
	name: true,
	weightUnit: true,
	bodyweightFraction: true,
	weightSetId: true,
	sets: {
		select: {
			reps: true,
			load: true,
			RIR: true,
			skipped: true,
			timeSeconds: true,
			distanceMeters: true,
			miniSets: { select: { reps: true, load: true, RIR: true } }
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
} satisfies Prisma.WorkoutExerciseSelect;

/**
 * Loads prior (`startedAt < before`) `WorkoutExercise` rows ONLY for the exercises present in `scope`
 * (`linkedIds` for linked rows; `unlinkedNames` for legacy `exerciseId: null` rows), grouped back into
 * chronological `PersonalRecordWorkout` containers for `computePersonalRecords`.
 */
export async function fetchScopedPriorExerciseWorkouts(
	userId: string,
	before: Date,
	scope: PersonalRecordExerciseScope
): Promise<PersonalRecordWorkout[]> {
	const orClauses: Prisma.WorkoutExerciseWhereInput[] = [];
	if (scope.linkedIds.length > 0) {
		orClauses.push({ exerciseId: { in: scope.linkedIds } });
	}
	if (scope.unlinkedNames.length > 0) {
		orClauses.push({
			exerciseId: null,
			name: { in: scope.unlinkedNames }
		});
	}
	if (orClauses.length === 0) return [];

	const rows = await prisma.workoutExercise.findMany({
		where: {
			workout: { userId, startedAt: { lt: before } },
			OR: orClauses
		},
		orderBy: [{ workout: { startedAt: 'asc' } }, { workoutId: 'asc' }, { exerciseIndex: 'asc' }],
		select: {
			...personalRecordExerciseSelect,
			workout: {
				select: {
					id: true,
					startedAt: true,
					userBodyweight: true
				}
			}
		}
	});

	const byWorkoutId = new Map<string, PersonalRecordWorkout>();
	for (const { workout, ...ex } of rows) {
		let container = byWorkoutId.get(workout.id);
		if (!container) {
			container = {
				id: workout.id,
				startedAt: workout.startedAt,
				userBodyweight: workout.userBodyweight,
				workoutExercises: []
			};
			byWorkoutId.set(workout.id, container);
		}
		container.workoutExercises.push(ex as PersonalRecordWorkoutExercise);
	}
	return [...byWorkoutId.values()];
}
