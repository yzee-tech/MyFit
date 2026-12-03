import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const read = (relPath: string) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('exercise name headings and cards wrap instead of truncating', () => {
	// Exercise detail page: wrapped Option B heading (text-xl), never truncate
	const detail = read('src/routes/exercises/[exerciseId]/+page.svelte');
	expect(detail).toMatch(/<h2[^>]*break-words[^>]*text-xl[^>]*>\{exercise\.name\}<\/h2>/);
	expect(detail).not.toMatch(/<h2[^>]*\btruncate\b[^>]*>\{exercise\.name\}<\/h2>/);

	// Stats progression chart header
	const chart = read('src/routes/stats/ExerciseStatsChart.svelte');
	expect(chart).toMatch(/<Card\.Title[^>]*break-words[^>]*>/);
	expect(chart).not.toMatch(/<Card\.Title[^>]*\btruncate\b[^>]*>/);

	// Live workout, past workout, quick-add sheet, and routine/block editor exercise rows/cards
	for (const file of [
		'src/routes/workouts/manage/exercises/(components)/WorkoutExerciseCard.svelte',
		'src/routes/workouts/manage/exercises/(components)/QuickAddSheet.svelte',
		'src/routes/workouts/[workoutId]/(components)/WorkoutExerciseCard.svelte',
		'src/lib/components/mesocycleAndExerciseSplit/ExerciseTemplateCard.svelte'
	]) {
		const source = read(file);
		expect(source, file).toMatch(/<span[^>]*break-words[^>]*>\{(?:props\.exerciseTemplate|exercise)\.name\}<\/span>/);
		expect(source, file).not.toMatch(
			/<span[^>]*\btruncate\b[^>]*>\{(?:props\.exerciseTemplate|exercise)\.name\}<\/span>/
		);
	}
});
