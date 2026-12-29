/**
 * Pure save-parity projection and shared Profile/Dashboard record evaluation for live workouts.
 * Kept free of Svelte runes and `$app` imports so unit tests can import it directly.
 */
import {
	dayKeyInTimeZone,
	foldWorkoutsIntoBests,
	RECORD_TYPE_ORDER,
	sameWhenShown,
	walkExercisePersonalRecords,
	type ExerciseBests,
	type PersonalRecordItem,
	type PersonalRecordProvenance,
	type PersonalRecordsDay,
	type PersonalRecordType,
	type PersonalRecordWorkout,
	type PersonalRecordWorkoutExercise
} from './personalRecords';
import type { DistanceUnit, ExerciseMeasure, WeightUnit } from './prismaEnums';
import {
	hasInvalidTickedDraftSet,
	projectExerciseForSave,
	type DraftExerciseMeasureInfo
} from './workoutSaveProjection';
import type { WorkoutExerciseInProgress } from './workoutUtils';

/** Server-resolved identity & display settings for an exercise name (exact match, matching Save) */
export type ResolvedServerExercise = {
	exerciseId: string | null;
	name: string;
	bodyweightFraction: number | null;
	repsOnly: boolean;
	assisted: boolean;
	measure: ExerciseMeasure;
	distanceUnit: DistanceUnit;
};

export type BuiltProjectedDraftWorkout = {
	workout: PersonalRecordWorkout;
	/** Maps each index in `workout.workoutExercises` back to the original index in the draft array */
	draftIndexByProjectedIndex: number[];
	/** Maps each exercise key to the server display/rounding distanceUnit */
	distanceUnitByKey: Map<string, DistanceUnit>;
	/** Draft indices skipped because draft logging measure differs from the server exercise's measure */
	measureMismatchIndices: number[];
};

const UNSAVED_ID_PREFIX = '__unsaved__:';

/**
 * Projects a live draft workout into the canonical kg / metre workout shape used by Save
 * (`projectExerciseForSave(..., 'preview')`) without mutating draft state.
 * Unmatched exercises use `__unsaved__:${name}` so duplicates in one draft group together without
 * colliding with legacy `exerciseId: null` history rows.
 */
export function buildProjectedDraftWorkout(input: {
	clientId: string;
	startedAt: Date;
	userBodyweightKg: number;
	exercises: readonly WorkoutExerciseInProgress[];
	measureOf: (name: string) => DraftExerciseMeasureInfo;
	resolvedByName: ReadonlyMap<string, ResolvedServerExercise>;
}): BuiltProjectedDraftWorkout {
	const workoutExercises: PersonalRecordWorkoutExercise[] = [];
	const draftIndexByProjectedIndex: number[] = [];
	const distanceUnitByKey = new Map<string, DistanceUnit>();
	const measureMismatchIndices: number[] = [];

	input.exercises.forEach((ex, draftIdx) => {
		const draftMeasure = input.measureOf(ex.name);
		const resolved = input.resolvedByName.get(ex.name);
		const isLinked = resolved !== undefined && resolved.exerciseId !== null;

		if (isLinked && resolved.measure !== draftMeasure.measure) {
			measureMismatchIndices.push(draftIdx);
			return;
		}

		// Convert draft inputs using the draft's own logging measure/unit (matching buildWorkoutSaveData).
		const preview = projectExerciseForSave(ex, draftMeasure, draftIdx, 'preview');
		if (preview.sets.length === 0) return;

		const exerciseId = isLinked ? resolved.exerciseId! : `${UNSAVED_ID_PREFIX}${ex.name}`;
		const displayDistanceUnit: DistanceUnit = isLinked ? resolved.distanceUnit : (draftMeasure.distanceUnit ?? 'KM');
		const key = `id:${exerciseId}`;
		distanceUnitByKey.set(key, displayDistanceUnit);

		workoutExercises.push({
			exerciseId,
			name: ex.name,
			weightUnit: (ex.weightUnit ?? 'KG') as WeightUnit,
			bodyweightFraction: isLinked ? resolved.bodyweightFraction : (ex.bodyweightFraction ?? null),
			weightSetId: ex.weightSetId ?? null,
			sets: preview.sets,
			exercise: {
				name: isLinked ? resolved.name : ex.name,
				repsOnly: isLinked ? resolved.repsOnly : false,
				assisted: isLinked ? resolved.assisted : false,
				distanceUnit: displayDistanceUnit
			}
		});
		draftIndexByProjectedIndex.push(draftIdx);
	});

	return {
		workout: {
			id: input.clientId,
			startedAt: input.startedAt,
			userBodyweight: input.userBodyweightKg,
			workoutExercises
		},
		draftIndexByProjectedIndex,
		distanceUnitByKey,
		measureMismatchIndices
	};
}

export type LiveExerciseMedalBucket = {
	setMedalsByIndex: Map<number, PersonalRecordItem[]>;
	sessionMedals: PersonalRecordItem[];
	allItems: PersonalRecordItem[];
	distanceUnit: DistanceUnit;
};

export type FinishRecordAttributionItem = {
	item: PersonalRecordItem;
	onProfile: boolean;
	onDashboard: boolean;
	/** True when this draft only ties or barely beats an already-saved same-day workout below display rounding */
	suppressLiveAlert: boolean;
};

export type FinishRecordSummaryEntry = {
	exerciseKey: string;
	exerciseName: string;
	draftExerciseIndex: number;
	distanceUnit: DistanceUnit;
	items: FinishRecordAttributionItem[];
};

export type EvaluateDraftRecordViewsInput = {
	clientId: string;
	startedAt: Date;
	userBodyweightKg: number;
	exercises: readonly WorkoutExerciseInProgress[];
	measureOf: (name: string) => DraftExerciseMeasureInfo;
	resolvedByName: ReadonlyMap<string, ResolvedServerExercise>;
	homeWeightUnit: WeightUnit;
	assistanceWeightSetIds: ReadonlySet<string>;
	profileInitialBests: ReadonlyMap<string, ExerciseBests>;
	dashboardInitialBests: ReadonlyMap<string, ExerciseBests>;
	recentWorkouts: readonly PersonalRecordWorkout[];
	timeZone: string;
	serverNow: Date;
	clientWorkoutSaved: boolean;
	dashboardWindow: { from: Date; to: Date };
	dashboardDays?: readonly PersonalRecordsDay[];
	dashboardUtcOffsetMinutes?: number;
	dashboardCutoffCovered: boolean;
	blockedExerciseNames?: ReadonlySet<string>;
};

export type EvaluatedDraftRecordViews = {
	alreadySaved: boolean;
	/** Index-addressed live medals & alerts (only items attributed on Profile walk and not suppressed/blocked) */
	liveByExerciseIndex: Map<number, LiveExerciseMedalBucket>;
	/** Deduplicated Finish summary with independent Profile and Dashboard attribution flags */
	summaryEntries: FinishRecordSummaryEntry[];
	totalMedalCount: number;
	/** True for any metric where live alert was suppressed due to a sub-display same-day gain or tie */
	suppressedLiveKeys: Set<string>;
	measureMismatchIndices: number[];
	distanceUnitByExerciseIndex: Map<number, DistanceUnit>;
};

const SET_LEVEL_SET: ReadonlySet<PersonalRecordType> = new Set(['1rm', 'weight', 'setVolume', 'distance', 'duration']);

const TYPE_TO_BEST_FIELD: Record<PersonalRecordType, keyof ExerciseBests> = {
	'1rm': 'oneRm',
	weight: 'weight',
	setVolume: 'setVolume',
	sessionVolume: 'sessionVolume',
	sessionReps: 'sessionReps',
	distance: 'distance',
	duration: 'duration'
};

function withPrevValue(item: PersonalRecordItem, prevVal: number): PersonalRecordItem {
	switch (item.type) {
		case '1rm':
		case 'weight':
		case 'setVolume':
		case 'sessionVolume':
			return { ...item, prevValueKg: prevVal };
		case 'sessionReps':
			return { ...item, prevValue: prevVal };
		case 'distance':
			return { ...item, prevValueMeters: prevVal };
		case 'duration':
			return { ...item, prevValueSeconds: prevVal };
	}
}

function itemNumericValue(item: PersonalRecordItem): number {
	switch (item.type) {
		case '1rm':
		case 'weight':
		case 'setVolume':
		case 'sessionVolume':
			return item.valueKg;
		case 'sessionReps':
			return item.value;
		case 'distance':
			return item.valueMeters;
		case 'duration':
			return item.valueSeconds;
	}
}

export function evaluateDraftRecordViews(input: EvaluateDraftRecordViewsInput): EvaluatedDraftRecordViews {
	const distanceUnitByExerciseIndex = new Map<number, DistanceUnit>();
	input.exercises.forEach((ex, idx) => {
		const resolved = input.resolvedByName.get(ex.name);
		const draftMeasure = input.measureOf(ex.name);
		const unit = resolved && resolved.exerciseId !== null ? resolved.distanceUnit : (draftMeasure.distanceUnit ?? 'KM');
		distanceUnitByExerciseIndex.set(idx, unit);
	});

	if (input.clientWorkoutSaved) {
		return {
			alreadySaved: true,
			liveByExerciseIndex: new Map(),
			summaryEntries: [],
			totalMedalCount: 0,
			suppressedLiveKeys: new Set(),
			measureMismatchIndices: [],
			distanceUnitByExerciseIndex
		};
	}

	if (hasInvalidTickedDraftSet(input.exercises, input.measureOf)) {
		return {
			alreadySaved: false,
			liveByExerciseIndex: new Map(),
			summaryEntries: [],
			totalMedalCount: 0,
			suppressedLiveKeys: new Set(),
			measureMismatchIndices: [],
			distanceUnitByExerciseIndex
		};
	}

	const projected = buildProjectedDraftWorkout({
		clientId: input.clientId,
		startedAt: input.startedAt,
		userBodyweightKg: input.userBodyweightKg,
		exercises: input.exercises,
		measureOf: input.measureOf,
		resolvedByName: input.resolvedByName
	});

	const blockedNames = input.blockedExerciseNames ?? new Set<string>();
	const blockedKeys = new Set<string>();
	input.exercises.forEach((ex, idx) => {
		if (!blockedNames.has(ex.name)) return;
		const resolved = input.resolvedByName.get(ex.name);
		if (resolved && resolved.exerciseId !== null) blockedKeys.add(`id:${resolved.exerciseId}`);
		else blockedKeys.add(`id:${UNSAVED_ID_PREFIX}${ex.name}`);
		void idx;
	});

	// Combine server saved workouts with the projected draft (filtering out any duplicate clientId just in case)
	const savedOnly = input.recentWorkouts.filter((w) => w.id !== input.clientId);
	const allWithDraft: PersonalRecordWorkout[] =
		projected.workout.workoutExercises.length > 0 ? [...savedOnly, projected.workout] : savedOnly;

	const profileDayKeyOf = dayKeyInTimeZone(input.timeZone);
	const draftProfileDayKey = profileDayKeyOf(input.startedAt);

	// 1. Profile walk: exact same rules as fetchProfileRecords (`serverNow` cutoff + dayKeyInTimeZone +
	//    latest-displayed-medal selection across rows sorted newest day first).
	const profileRows = walkExercisePersonalRecords(
		allWithDraft,
		{ from: new Date(0), to: input.serverNow },
		{
			homeWeightUnit: input.homeWeightUnit,
			assistanceWeightSetIds: input.assistanceWeightSetIds,
			dayKeyOf: profileDayKeyOf,
			initialBests: input.profileInitialBests,
			distanceUnitByKey: projected.distanceUnitByKey
		}
	);

	// Latest displayed medal per (exerciseKey, type) matches buildProfileRecords lines 86-108
	const profileHolderByKey = new Map<
		string,
		Map<
			PersonalRecordType,
			{ item: PersonalRecordItem; distanceUnit: DistanceUnit; provenance: PersonalRecordProvenance }
		>
	>();
	for (const row of profileRows) {
		let byType = profileHolderByKey.get(row.exerciseKey);
		if (!byType) {
			byType = new Map();
			profileHolderByKey.set(row.exerciseKey, byType);
		}
		for (const item of row.items) {
			if (byType.has(item.type)) continue;
			const provenance = row.provenanceByType[item.type];
			if (provenance) {
				byType.set(item.type, { item, distanceUnit: row.distanceUnit, provenance });
			}
		}
	}

	// Saved-only bests on the draft's local day (for separating live alert suppression from Finish attribution)
	const savedSameDayWorkouts = savedOnly.filter((w) => {
		const d = new Date(w.startedAt);
		return !Number.isNaN(d.getTime()) && d < input.serverNow && profileDayKeyOf(d) === draftProfileDayKey;
	});
	const savedSameDayBests = foldWorkoutsIntoBests(savedSameDayWorkouts, profileDayKeyOf, input.assistanceWeightSetIds);

	// 2. Dashboard walk: exact same rules as stats.personalRecords (phone's rolling 7-day window, days/offset).
	const dashboardHolderByKey = new Map<
		string,
		Map<
			PersonalRecordType,
			{ item: PersonalRecordItem; distanceUnit: DistanceUnit; provenance: PersonalRecordProvenance }
		>
	>();
	if (input.dashboardCutoffCovered) {
		const dashboardRows = walkExercisePersonalRecords(allWithDraft, input.dashboardWindow, {
			homeWeightUnit: input.homeWeightUnit,
			assistanceWeightSetIds: input.assistanceWeightSetIds,
			days: input.dashboardDays,
			utcOffsetMinutes: input.dashboardUtcOffsetMinutes,
			initialBests: input.dashboardInitialBests,
			distanceUnitByKey: projected.distanceUnitByKey
		});
		for (const row of dashboardRows) {
			for (const item of row.items) {
				const provenance = row.provenanceByType[item.type];
				if (!provenance || provenance.workoutId !== input.clientId) continue;
				let byType = dashboardHolderByKey.get(row.exerciseKey);
				if (!byType) {
					byType = new Map();
					dashboardHolderByKey.set(row.exerciseKey, byType);
				}
				if (!byType.has(item.type)) {
					byType.set(item.type, { item, distanceUnit: row.distanceUnit, provenance });
				}
			}
		}
	}

	const isSuppressedLive = (exerciseKey: string, item: PersonalRecordItem, distanceUnit: DistanceUnit): boolean => {
		const sameDayBest = savedSameDayBests.get(exerciseKey)?.[TYPE_TO_BEST_FIELD[item.type]]?.value;
		if (sameDayBest === undefined) return false;
		const draftValue = itemNumericValue(item);
		if (draftValue <= sameDayBest) return true;
		return sameWhenShown(withPrevValue(item, sameDayBest), input.homeWeightUnit, distanceUnit);
	};

	const liveByExerciseIndex = new Map<number, LiveExerciseMedalBucket>();
	const suppressedLiveKeys = new Set<string>();
	const summaryByKey = new Map<string, FinishRecordSummaryEntry>();

	const ensureSummaryEntry = (
		exerciseKey: string,
		draftExerciseIndex: number,
		distanceUnit: DistanceUnit
	): FinishRecordSummaryEntry => {
		let entry = summaryByKey.get(exerciseKey);
		if (!entry) {
			const exName = input.exercises[draftExerciseIndex]?.name ?? exerciseKey;
			entry = { exerciseKey, exerciseName: exName, draftExerciseIndex, distanceUnit, items: [] };
			summaryByKey.set(exerciseKey, entry);
		}
		return entry;
	};

	// Union of all exercise keys where either Profile or Dashboard attributes a medal to this draft
	const allCandidateKeys = new Set<string>([...profileHolderByKey.keys(), ...dashboardHolderByKey.keys()]);

	for (const exerciseKey of allCandidateKeys) {
		if (blockedKeys.has(exerciseKey)) continue;

		const profileMap = profileHolderByKey.get(exerciseKey);
		const dashboardMap = dashboardHolderByKey.get(exerciseKey);

		for (const recordType of RECORD_TYPE_ORDER) {
			const profileHit = profileMap?.get(recordType);
			const onProfile = profileHit !== undefined && profileHit.provenance.workoutId === input.clientId;
			const dashboardHit = dashboardMap?.get(recordType);
			const onDashboard = dashboardHit !== undefined;
			if (!onProfile && !onDashboard) continue;

			const primary = onProfile ? profileHit! : dashboardHit!;
			const draftExerciseIndex = projected.draftIndexByProjectedIndex[primary.provenance.exerciseIndex];
			if (draftExerciseIndex === undefined) continue;

			const suppressLiveAlert = onProfile ? isSuppressedLive(exerciseKey, primary.item, primary.distanceUnit) : true;

			if (suppressLiveAlert && onProfile) {
				suppressedLiveKeys.add(`${draftExerciseIndex}\u0000${recordType}`);
			}

			// Finish summary tracks stored-result attribution independently of live alert suppression
			const summaryEntry = ensureSummaryEntry(exerciseKey, draftExerciseIndex, primary.distanceUnit);
			summaryEntry.items.push({
				item: primary.item,
				onProfile,
				onDashboard,
				suppressLiveAlert
			});

			// Live exercise-card medals & alerts fire only when attributed on Profile walk and not suppressed
			if (onProfile && !suppressLiveAlert) {
				let bucket = liveByExerciseIndex.get(draftExerciseIndex);
				if (!bucket) {
					bucket = {
						setMedalsByIndex: new Map(),
						sessionMedals: [],
						allItems: [],
						distanceUnit: primary.distanceUnit
					};
					liveByExerciseIndex.set(draftExerciseIndex, bucket);
				}
				bucket.allItems.push(primary.item);
				if (SET_LEVEL_SET.has(recordType) && primary.provenance.setIndex !== null) {
					const setIdx = primary.provenance.setIndex;
					const list = bucket.setMedalsByIndex.get(setIdx) ?? [];
					list.push(primary.item);
					bucket.setMedalsByIndex.set(setIdx, list);
				} else {
					bucket.sessionMedals.push(primary.item);
				}
			}
		}
	}

	const summaryEntries = [...summaryByKey.values()].sort((a, b) => a.draftExerciseIndex - b.draftExerciseIndex);
	const totalMedalCount = summaryEntries.reduce((sum, entry) => sum + entry.items.length, 0);

	return {
		alreadySaved: false,
		liveByExerciseIndex,
		summaryEntries,
		totalMedalCount,
		suppressedLiveKeys,
		measureMismatchIndices: projected.measureMismatchIndices,
		distanceUnitByExerciseIndex
	};
}
