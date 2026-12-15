/**
 * The Profile's records: each exercise's current best of every record type (a medal), grouped by muscle
 * group, plus the lifetime totals and the milestone shelf. Built from `computePersonalRecords` over all
 * history, whose rows come newest day first, so the first item of a type for an exercise is its current medal.
 */
import { muscleGroupLabel } from './muscleShares';
import {
	RECORD_TYPE_ORDER,
	lifetimeVolumeInUnit,
	milestoneLadder,
	nextMilestone,
	type MilestoneType,
	type PersonalRecordItem,
	type PersonalRecordRow,
	type PersonalRecordType
} from './personalRecords';
import type { DistanceUnit, ExerciseMeasure, MuscleGroup, WeightUnit } from './prismaEnums';

/** What the Profile needs to know about an exercise, from its latest workout */
export type ProfileExerciseMeta = {
	exerciseId: string | null;
	name: string;
	archived: boolean;
	targetMuscleGroup: MuscleGroup;
	customMuscleGroup: string | null;
	measure: ExerciseMeasure;
};

export type ProfileMedal = { type: PersonalRecordType; dayKey: string; item: PersonalRecordItem };

export type ProfileExercise = {
	exerciseKey: string;
	exerciseId: string | null;
	name: string;
	archived: boolean;
	distanceUnit: DistanceUnit;
	latestDayKey: string;
	medals: ProfileMedal[];
};

export type ProfileGroup = {
	key: string;
	label: string;
	medalCount: number;
	latestDayKey: string;
	exercises: ProfileExercise[];
};

/** An earned milestone and the workout that reached it */
export type ProfileEarnedMilestone = { threshold: number; workoutId: string };

export type ProfileShelfEntry = { total: number; earned: ProfileEarnedMilestone[]; next: number };

export type ProfileRecords = {
	homeWeightUnit: WeightUnit;
	totals: { workouts: number; volumeKg: number; reps: number };
	shelf: Record<MilestoneType, ProfileShelfEntry>;
	trophy: { medalCount: number; exerciseCount: number; latestDayKey: string | null };
	groups: ProfileGroup[];
};

/** The group an exercise is listed under: Cardio for anything not measured in reps, a custom group by its name */
export function profileGroupLabel(
	meta: Pick<ProfileExerciseMeta, 'targetMuscleGroup' | 'customMuscleGroup' | 'measure'>
) {
	if (meta.measure !== 'Reps' || meta.targetMuscleGroup === 'Cardio') return 'Cardio';
	if (meta.targetMuscleGroup === 'Custom') return meta.customMuscleGroup?.trim() || 'Custom';
	return muscleGroupLabel(meta.targetMuscleGroup);
}

const byLatestThenName = (a: { latestDayKey: string }, b: { latestDayKey: string }, nameA: string, nameB: string) =>
	a.latestDayKey < b.latestDayKey ? 1 : a.latestDayKey > b.latestDayKey ? -1 : nameA.localeCompare(nameB);

export function buildProfileRecords(input: {
	rows: readonly PersonalRecordRow[];
	meta: ReadonlyMap<string, ProfileExerciseMeta>;
	totals: { workouts: number; volumeKg: number; reps: number };
	homeWeightUnit: WeightUnit;
	/** From the same walk as `totals`, so every milestone up to a total has its workout */
	milestoneWorkoutIds: Record<MilestoneType, ReadonlyMap<number, string>>;
}): ProfileRecords {
	const { rows, meta, totals, homeWeightUnit, milestoneWorkoutIds } = input;

	// Newest day first: the first item of a type for an exercise is the one that holds the record now
	const exercises = new Map<string, ProfileExercise>();
	for (const row of rows) {
		if (row.kind !== 'exercise') continue;
		const info = meta.get(row.exerciseKey);
		if (!info) continue;
		let exercise = exercises.get(row.exerciseKey);
		if (!exercise) {
			exercise = {
				exerciseKey: row.exerciseKey,
				exerciseId: info.exerciseId,
				name: info.name,
				archived: info.archived,
				distanceUnit: row.distanceUnit,
				latestDayKey: row.dayKey,
				medals: []
			};
			exercises.set(row.exerciseKey, exercise);
		}
		for (const item of row.items) {
			if (exercise.medals.some((medal) => medal.type === item.type)) continue;
			exercise.medals.push({ type: item.type, dayKey: row.dayKey, item });
		}
		if (row.dayKey > exercise.latestDayKey) exercise.latestDayKey = row.dayKey;
	}

	const groups = new Map<string, ProfileGroup>();
	for (const exercise of exercises.values()) {
		exercise.medals.sort((a, b) => RECORD_TYPE_ORDER.indexOf(a.type) - RECORD_TYPE_ORDER.indexOf(b.type));
		const label = profileGroupLabel(meta.get(exercise.exerciseKey)!);
		let group = groups.get(label);
		if (!group) {
			group = { key: label, label, medalCount: 0, latestDayKey: exercise.latestDayKey, exercises: [] };
			groups.set(label, group);
		}
		group.exercises.push(exercise);
		group.medalCount += exercise.medals.length;
		if (exercise.latestDayKey > group.latestDayKey) group.latestDayKey = exercise.latestDayKey;
	}
	for (const group of groups.values()) {
		group.exercises.sort((a, b) => byLatestThenName(a, b, a.name, b.name));
	}
	const sortedGroups = [...groups.values()].sort((a, b) => byLatestThenName(a, b, a.label, b.label));

	const shelfOf = (counter: MilestoneType, total: number): ProfileShelfEntry => ({
		total,
		earned: milestoneLadder(counter, total).map((threshold) => ({
			threshold,
			workoutId: milestoneWorkoutIds[counter].get(threshold)!
		})),
		next: nextMilestone(counter, total)
	});
	const medalCount = sortedGroups.reduce((sum, group) => sum + group.medalCount, 0);
	const latestDayKey = sortedGroups.reduce<string | null>(
		(latest, group) => (latest === null || group.latestDayKey > latest ? group.latestDayKey : latest),
		null
	);

	return {
		homeWeightUnit,
		totals,
		shelf: {
			workouts: shelfOf('workouts', totals.workouts),
			volume: shelfOf('volume', lifetimeVolumeInUnit(totals.volumeKg, homeWeightUnit)),
			reps: shelfOf('reps', totals.reps)
		},
		trophy: { medalCount, exerciseCount: sortedGroups.reduce((sum, g) => sum + g.exercises.length, 0), latestDayKey },
		groups: sortedGroups
	};
}
