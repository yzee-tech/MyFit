import { test, expect } from '@playwright/test';
import { config } from 'dotenv';
config();
import { prisma } from '../../src/lib/prisma';

/**
 * Guardrail on the four workout-hierarchy indexes so a future schema or migration change cannot
 * silently drop them and turn per-user reads or cascading deletes back into full-table scans.
 */

type PgIndexRow = {
	tableName: string;
	indexName: string;
	columns: string[];
};

const EXPECTED_WORKOUT_INDEXES: PgIndexRow[] = [
	{
		tableName: 'Workout',
		indexName: 'Workout_userId_startedAt_idx',
		columns: ['userId', 'startedAt']
	},
	{
		tableName: 'WorkoutExercise',
		indexName: 'WorkoutExercise_workoutId_idx',
		columns: ['workoutId']
	},
	{
		tableName: 'WorkoutExerciseMiniSet',
		indexName: 'WorkoutExerciseMiniSet_workoutExerciseSetId_idx',
		columns: ['workoutExerciseSetId']
	},
	{
		tableName: 'WorkoutExerciseSet',
		indexName: 'WorkoutExerciseSet_workoutExerciseId_idx',
		columns: ['workoutExerciseId']
	}
];

test('the four workout hierarchy indexes exist and are valid in PostgreSQL', async () => {
	const names = EXPECTED_WORKOUT_INDEXES.map((i) => i.indexName);
	const rows = await prisma.$queryRaw<PgIndexRow[]>`
		SELECT
			tbl.relname AS "tableName",
			idx.relname AS "indexName",
			ARRAY(
				SELECT att.attname
				FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
				JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = k.attnum
				ORDER BY k.ord
			) AS columns
		FROM pg_index ix
		JOIN pg_class idx ON idx.oid = ix.indexrelid
		JOIN pg_class tbl ON tbl.oid = ix.indrelid
		JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
		WHERE ns.nspname = 'public'
		  AND ix.indisvalid = true
		  AND idx.relname = ANY(${names}::text[])
		ORDER BY tbl.relname, idx.relname
	`;

	expect(rows).toEqual(EXPECTED_WORKOUT_INDEXES);
});
