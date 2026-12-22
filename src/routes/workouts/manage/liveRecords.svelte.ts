/**
 * Live in-workout personal record evaluation, scoped baseline caching, and once-per-exercise/type
 * alert pills. Disabled completely when editing a past workout (`editingWorkoutId !== null`).
 */
import { browser } from '$app/environment';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { trpcSolo } from '$lib/trpc/client';
import { workoutOutbox } from '$lib/workoutOutbox.svelte';
import {
	dayKeyInTimeZone,
	evaluateLiveExerciseRecords,
	formatPersonalRecordItem,
	RECORD_SHORT_LABELS,
	type ExerciseLiveBaseline,
	type LiveExerciseRecordResult,
	type PersonalRecordItem,
	type PersonalRecordType
} from '$lib/utils/personalRecords';
import { toLiveRecordExercise } from '$lib/utils/liveWorkoutRecords';
import type { DistanceUnit, WeightUnit } from '$lib/utils/prismaEnums';
import { browserTimeZone } from '$lib/utils/workoutUtils';
import { workoutRunes, type PersistedLiveRecordState } from './workoutRunes.svelte';

const ALERT_DURATION_MS = 4500;
const ANNOUNCED_SEP = '\u0000';

export type ActiveRecordAlert = {
	leadType: PersonalRecordType;
	extraCount: number;
	label: string;
	types: PersonalRecordType[];
	shownAt: number;
};

export type LiveWorkoutRecordSummaryEntry = {
	exerciseName: string;
	distanceUnit: DistanceUnit;
	items: PersonalRecordItem[];
};

const EMPTY_RESULT: LiveExerciseRecordResult = {
	setMedalsByIndex: new Map(),
	sessionMedals: [],
	allItems: []
};

function announcedKey(exerciseName: string, type: PersonalRecordType): string {
	return `${exerciseName}${ANNOUNCED_SEP}${type}`;
}

function isoOf(value: Date | string): string {
	const d = value instanceof Date ? value : new Date(value);
	return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

function buildScope(userId: string | null): {
	workoutKey: string;
	baselineScopeKey: string;
	startedAt: Date;
	timeZone: string;
	localDayKey: string;
} | null {
	if (!userId || workoutRunes.editingWorkoutId !== null || workoutRunes.workoutData === null) return null;
	const startedAt = new Date(workoutRunes.workoutData.startedAt);
	if (Number.isNaN(startedAt.getTime())) return null;
	const startedAtIso = isoOf(startedAt);
	const timeZone = browserTimeZone() ?? 'UTC';
	const localDayKey = dayKeyInTimeZone(timeZone)(startedAt);
	const workoutIdentity = workoutRunes.liveSessionId ?? startedAtIso;
	const workoutKey = `${userId}|${workoutIdentity}`;
	const baselineScopeKey = `${workoutKey}|${startedAtIso}|${timeZone}|${localDayKey}`;
	return { workoutKey, baselineScopeKey, startedAt, timeZone, localDayKey };
}

function createLiveRecords() {
	let activeUserId = $state<string | null>(null);
	let requestSeq = 0;
	let inFlightScopeKey: string | null = null;
	let inFlightNames = new Set<string>();
	let needsRetry = false;
	let lastSentCount = workoutOutbox.sentCount;

	// Transient alert pills keyed by exercise name; auto-dismissed after ALERT_DURATION_MS
	const activeAlerts = new SvelteMap<string, ActiveRecordAlert>();
	const alertTimers = new Map<string, ReturnType<typeof setTimeout>>();
	let politeAnnouncement = $state('');

	function clearAlerts() {
		for (const timer of alertTimers.values()) clearTimeout(timer);
		alertTimers.clear();
		activeAlerts.clear();
		politeAnnouncement = '';
	}

	const currentScope = $derived(buildScope(activeUserId));

	const validState = $derived.by((): PersistedLiveRecordState | null => {
		const scope = currentScope;
		const saved = workoutRunes.liveRecordState;
		if (!scope || !saved) return null;
		if (saved.baselineScopeKey !== scope.baselineScopeKey) return null;
		return saved;
	});

	const baselinesByName = $derived.by((): Map<string, ExerciseLiveBaseline> => {
		const map = new Map<string, ExerciseLiveBaseline>();
		if (!validState) return map;
		for (const [name, baseline] of validState.baselines) {
			map.set(name, baseline);
		}
		return map;
	});

	const homeWeightUnit = $derived<WeightUnit>(
		validState?.homeWeightUnit ?? workoutRunes.workoutData?.homeWeightUnit ?? 'KG'
	);

	const evaluationsByExercise = $derived.by((): Map<string, LiveExerciseRecordResult> => {
		const map = new Map<string, LiveExerciseRecordResult>();
		if (!validState || !workoutRunes.workoutData || !workoutRunes.workoutExercises) return map;
		const userBodyweightKg = workoutRunes.workoutData.userBodyweight ?? 0;
		const assistanceIds = new Set(validState.assistanceWeightSetIds);

		for (const ex of workoutRunes.workoutExercises) {
			const baseline = baselinesByName.get(ex.name);
			if (!baseline) continue;
			const canonical = toLiveRecordExercise(ex, baseline, workoutRunes.measureOf(ex.name));
			if (!canonical) continue;
			const result = evaluateLiveExerciseRecords({
				exercise: canonical,
				userBodyweightKg,
				baseline,
				homeWeightUnit: validState.homeWeightUnit,
				assistanceWeightSetIds: assistanceIds
			});
			if (result.allItems.length > 0) {
				map.set(ex.name, result);
			}
		}
		return map;
	});

	const summaryEntries = $derived.by((): LiveWorkoutRecordSummaryEntry[] => {
		if (!workoutRunes.workoutExercises) return [];
		const entries: LiveWorkoutRecordSummaryEntry[] = [];
		for (const ex of workoutRunes.workoutExercises) {
			const evalResult = evaluationsByExercise.get(ex.name);
			if (!evalResult || evalResult.allItems.length === 0) continue;
			const baseline = baselinesByName.get(ex.name);
			entries.push({
				exerciseName: ex.name,
				distanceUnit: baseline?.distanceUnit ?? 'KM',
				items: evalResult.allItems
			});
		}
		return entries;
	});

	const totalMedalCount = $derived(summaryEntries.reduce((sum, entry) => sum + entry.items.length, 0));

	async function fetchBaselines(
		scope: NonNullable<ReturnType<typeof buildScope>>,
		names: string[],
		replaceAll: boolean
	) {
		if (!browser || names.length === 0) return;
		if (navigator.onLine === false) {
			needsRetry = true;
			return;
		}
		if (!replaceAll && inFlightScopeKey === scope.baselineScopeKey && names.every((n) => inFlightNames.has(n))) {
			return;
		}

		const seq = ++requestSeq;
		inFlightScopeKey = scope.baselineScopeKey;
		inFlightNames = new Set(names);
		needsRetry = false;

		let response: Awaited<ReturnType<ReturnType<typeof trpcSolo>['workouts']['recordBests']['query']>>;
		try {
			response = await trpcSolo().workouts.recordBests.query({
				exerciseNames: names,
				workoutStartedAt: scope.startedAt.toISOString(),
				timeZone: scope.timeZone
			});
		} catch {
			if (seq === requestSeq) {
				inFlightScopeKey = null;
				inFlightNames.clear();
				needsRetry = true;
			}
			return;
		}

		// Ignore late responses after discard, replacement, retiming, day change, account switch, or newer refresh
		if (seq !== requestSeq) return;
		inFlightScopeKey = null;
		inFlightNames.clear();

		const latestScope = buildScope(activeUserId);
		if (!latestScope || latestScope.baselineScopeKey !== scope.baselineScopeKey) return;

		const existing = workoutRunes.liveRecordState;
		const sameWorkout = existing?.workoutKey === scope.workoutKey;
		const sameBaselineScope = existing?.baselineScopeKey === scope.baselineScopeKey;
		const mergedBaselines = new Map<string, ExerciseLiveBaseline>();
		if (!replaceAll && sameBaselineScope && existing) {
			for (const [k, v] of existing.baselines) mergedBaselines.set(k, v);
		}
		for (const [k, v] of response.baselines) mergedBaselines.set(k, v);

		workoutRunes.liveRecordState = {
			workoutKey: scope.workoutKey,
			baselineScopeKey: scope.baselineScopeKey,
			homeWeightUnit: response.homeWeightUnit,
			assistanceWeightSetIds: response.assistanceWeightSetIds,
			baselines: [...mergedBaselines.entries()],
			announced: sameWorkout && existing ? existing.announced : []
		};
	}

	function scheduleAlert(exerciseName: string, items: PersonalRecordItem[], distanceUnit: DistanceUnit) {
		const leadType = items[0].type;
		const extraCount = items.length - 1;
		const label =
			extraCount > 0
				? `New PR · ${RECORD_SHORT_LABELS[leadType]} +${extraCount}`
				: `New PR · ${RECORD_SHORT_LABELS[leadType]}`;

		const prevTimer = alertTimers.get(exerciseName);
		if (prevTimer) clearTimeout(prevTimer);

		activeAlerts.set(exerciseName, {
			leadType,
			extraCount,
			label,
			types: items.map((item) => item.type),
			shownAt: Date.now()
		});

		const timer = setTimeout(() => {
			activeAlerts.delete(exerciseName);
			alertTimers.delete(exerciseName);
		}, ALERT_DURATION_MS);
		alertTimers.set(exerciseName, timer);

		const formattedList = items
			.map((item) => formatPersonalRecordItem(item, homeWeightUnit, distanceUnit, true).valueText)
			.join(', ');
		politeAnnouncement = `New record on ${exerciseName}: ${formattedList}`;
	}

	/**
	 * Call from an `$effect` in the workout manage layout so scope changes, newly added exercises,
	 * outbox flushes (`sentCount`), and once-per-exercise/type announcements stay in sync.
	 */
	function sync(userId: string | null) {
		if (!browser) return;
		activeUserId = userId;

		const scope = buildScope(userId);
		const exercises = workoutRunes.workoutExercises;
		const sentCount = workoutOutbox.sentCount;

		if (!scope || !exercises) {
			untrack(() => {
				if (inFlightScopeKey !== null) {
					requestSeq++;
					inFlightScopeKey = null;
					inFlightNames.clear();
				}
				needsRetry = false;
				clearAlerts();
			});
			return;
		}

		// Collect exercise names while reactive
		const uniqueNames = [...new Set(exercises.map((ex) => ex.name).filter(Boolean))];
		// Track evaluation results so newly earned records trigger once-only alerts immediately
		const evalSnapshot = evaluationsByExercise;

		untrack(() => {
			const existing = workoutRunes.liveRecordState;

			// Account or workout changed -> drop stale baselines & announcements immediately
			if (existing && existing.workoutKey !== scope.workoutKey) {
				requestSeq++;
				inFlightScopeKey = null;
				inFlightNames.clear();
				clearAlerts();
				workoutRunes.liveRecordState = null;
			} else if (existing && existing.baselineScopeKey !== scope.baselineScopeKey) {
				// Retimed or crossed day/timezone -> drop stale baselines immediately, keep same-workout announced keys
				requestSeq++;
				inFlightScopeKey = null;
				inFlightNames.clear();
				clearAlerts();
				workoutRunes.liveRecordState = {
					workoutKey: scope.workoutKey,
					baselineScopeKey: scope.baselineScopeKey,
					homeWeightUnit: existing.homeWeightUnit,
					assistanceWeightSetIds: existing.assistanceWeightSetIds,
					baselines: [],
					announced: existing.announced
				};
			}

			// An earlier queued workout from today just flushed to the server: refresh all baselines
			if (sentCount !== lastSentCount) {
				lastSentCount = sentCount;
				requestSeq++;
				inFlightScopeKey = null;
				inFlightNames.clear();
				const cur = workoutRunes.liveRecordState;
				if (cur && cur.baselineScopeKey === scope.baselineScopeKey) {
					workoutRunes.liveRecordState = { ...cur, baselines: [] };
				}
				if (uniqueNames.length > 0) void fetchBaselines(scope, uniqueNames, true);
				return;
			}

			const current = workoutRunes.liveRecordState;
			const knownNames = new Set(
				current?.baselineScopeKey === scope.baselineScopeKey ? current.baselines.map(([n]) => n) : []
			);
			const missing = uniqueNames.filter((n) => !knownNames.has(n));
			if (missing.length > 0) {
				void fetchBaselines(scope, missing, false);
			}

			// Trigger once-per-exercise/type alerts only for exercises with valid baselines
			if (current && current.baselineScopeKey === scope.baselineScopeKey && evalSnapshot.size > 0) {
				const announcedSet = new Set(current.announced);
				const newlyAnnouncedKeys: string[] = [];

				for (const [exerciseName, result] of evalSnapshot) {
					const freshItems = result.allItems.filter((item) => !announcedSet.has(announcedKey(exerciseName, item.type)));
					if (freshItems.length === 0) continue;
					for (const item of freshItems) {
						const k = announcedKey(exerciseName, item.type);
						announcedSet.add(k);
						newlyAnnouncedKeys.push(k);
					}
					const baseline = current.baselines.find(([n]) => n === exerciseName)?.[1];
					scheduleAlert(exerciseName, freshItems, baseline?.distanceUnit ?? 'KM');
				}

				if (newlyAnnouncedKeys.length > 0) {
					workoutRunes.liveRecordState = {
						...current,
						announced: [...announcedSet]
					};
				}
			}

			// Hide any active pill if all records on that exercise were unticked/removed
			for (const exerciseName of [...activeAlerts.keys()]) {
				if (!evalSnapshot.has(exerciseName)) {
					const timer = alertTimers.get(exerciseName);
					if (timer) clearTimeout(timer);
					alertTimers.delete(exerciseName);
					activeAlerts.delete(exerciseName);
				}
			}
		});
	}

	/** Retries fetching missing baselines when the browser reconnects */
	function handleOnline() {
		if (!browser) return;
		const scope = buildScope(activeUserId);
		const exercises = workoutRunes.workoutExercises;
		if (!scope || !exercises) return;
		const current = workoutRunes.liveRecordState;
		const knownNames = new Set(
			current?.baselineScopeKey === scope.baselineScopeKey ? current.baselines.map(([n]) => n) : []
		);
		const missing = [...new Set(exercises.map((ex) => ex.name).filter((n) => n && !knownNames.has(n)))];
		if (needsRetry || missing.length > 0) {
			void fetchBaselines(scope, missing.length > 0 ? missing : [...knownNames], false);
		}
	}

	return {
		sync,
		handleOnline,
		get homeWeightUnit() {
			return homeWeightUnit;
		},
		get politeAnnouncement() {
			return politeAnnouncement;
		},
		get summaryEntries() {
			return summaryEntries;
		},
		get totalMedalCount() {
			return totalMedalCount;
		},
		resultFor(exerciseName: string): LiveExerciseRecordResult {
			return evaluationsByExercise.get(exerciseName) ?? EMPTY_RESULT;
		},
		distanceUnitFor(exerciseName: string): DistanceUnit {
			return baselinesByName.get(exerciseName)?.distanceUnit ?? 'KM';
		},
		setMedalsFor(exerciseName: string, setIndex: number): PersonalRecordItem[] {
			return evaluationsByExercise.get(exerciseName)?.setMedalsByIndex.get(setIndex) ?? [];
		},
		sessionMedalsFor(exerciseName: string): PersonalRecordItem[] {
			return evaluationsByExercise.get(exerciseName)?.sessionMedals ?? [];
		},
		alertFor(exerciseName: string): ActiveRecordAlert | null {
			const alert = activeAlerts.get(exerciseName);
			if (!alert || !evaluationsByExercise.has(exerciseName)) return null;
			return alert;
		}
	};
}

export const liveRecords = createLiveRecords();
