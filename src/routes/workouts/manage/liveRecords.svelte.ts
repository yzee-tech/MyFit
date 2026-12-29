/**
 * Live in-workout personal record evaluation, generation-keyed server revalidation (never storing
 * baselines in localStorage), reactive workoutOutbox hard-blocking, and once-per-exercise/type
 * accessible alert pills. Disabled completely when editing a past workout (`editingWorkoutId !== null`).
 */
import { browser } from '$app/environment';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { trpcSolo } from '$lib/trpc/client';
import { workoutOutbox } from '$lib/workoutOutbox.svelte';
import { OUTBOX_KEY } from '$lib/utils/outbox';
import {
	evaluateDraftRecordViews,
	type EvaluatedDraftRecordViews,
	type FinishRecordSummaryEntry,
	type LiveExerciseMedalBucket,
	type ResolvedServerExercise
} from '$lib/utils/liveWorkoutRecords';
import {
	dayKeyInTimeZone,
	formatPersonalRecordItem,
	personalRecordsDays,
	personalRecordsWindow,
	RECORD_SHORT_LABELS,
	type ExerciseBests,
	type PersonalRecordItem,
	type PersonalRecordsDay,
	type PersonalRecordType,
	type PersonalRecordWorkout
} from '$lib/utils/personalRecords';
import type { DistanceUnit, WeightUnit } from '$lib/utils/prismaEnums';
import { isLevelUnit } from '$lib/utils/weightUnits';
import { browserTimeZone } from '$lib/utils/workoutUtils';
import { workoutRunes } from './workoutRunes.svelte';

const ALERT_DURATION_MS = 4500;
const AUTO_RETRY_DELAY_MS = 600;
const ANNOUNCED_SEP = '\u0000';

export type LiveRecordStatus = 'idle' | 'loading' | 'confirmed' | 'unavailable';
export type OutboxBlockerState = 'none' | 'waiting' | 'needsAction';

export type ActiveRecordAlert = {
	exerciseName: string;
	leadType: PersonalRecordType;
	extraCount: number;
	label: string;
	types: PersonalRecordType[];
	shownAt: number;
};

type AnnouncementPart = {
	exerciseName: string;
	type: PersonalRecordType;
	valueText: string;
};

type ServerRecordSnapshot = {
	scopeKey: string;
	outboxFingerprint: string;
	loadedNames: Set<string>;
	homeWeightUnit: WeightUnit;
	assistanceWeightSetIds: Set<string>;
	serverNow: Date;
	clientWorkoutSaved: boolean;
	dashboardCutoffCovered: boolean;
	resolvedByName: Map<string, ResolvedServerExercise>;
	profileInitialBests: Map<string, ExerciseBests>;
	dashboardInitialBests: Map<string, ExerciseBests>;
	recentWorkouts: PersonalRecordWorkout[];
	dashboardWindow: { from: Date; to: Date };
	dashboardDays: PersonalRecordsDay[];
	dashboardUtcOffsetMinutes: number;
};

type ComputedOutboxInfo = {
	fingerprint: string;
	stateByExerciseName: Map<string, 'waiting' | 'needsAction'>;
	blockedNamesSet: Set<string>;
};

const EMPTY_EVAL: EvaluatedDraftRecordViews = {
	alreadySaved: false,
	liveByExerciseIndex: new Map(),
	summaryEntries: [],
	totalMedalCount: 0,
	suppressedLiveKeys: new Set(),
	measureMismatchIndices: [],
	distanceUnitByExerciseIndex: new Map()
};

function announcedKey(exerciseKey: string, type: PersonalRecordType): string {
	return `${exerciseKey}${ANNOUNCED_SEP}${type}`;
}

function isoOf(value: Date | string): string {
	const d = value instanceof Date ? value : new Date(value);
	return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

function normalizeUnit(unit: WeightUnit | null | undefined): WeightUnit {
	return !unit || isLevelUnit(unit) ? 'KG' : unit;
}

function isBrowserOnline(): boolean {
	return navigator.onLine !== false;
}

function computeOutboxInfo(): ComputedOutboxInfo {
	const entries = workoutOutbox.entries;
	if (entries.length === 0) {
		return { fingerprint: 'empty', stateByExerciseName: new Map(), blockedNamesSet: new Set() };
	}
	const stateByExerciseName = new Map<string, 'waiting' | 'needsAction'>();
	const parts: string[] = [];
	const sorted = [...entries].sort((a, b) => a.clientId.localeCompare(b.clientId));
	for (const entry of sorted) {
		const isNeedsAction = entry.state === 'refused' || entry.state === 'signIn';
		const exerciseNames = (entry.request.workoutExercises ?? []).map((ex) => ex.name).filter(Boolean);
		for (const name of exerciseNames) {
			const prev = stateByExerciseName.get(name);
			if (isNeedsAction || !prev) {
				stateByExerciseName.set(name, isNeedsAction ? 'needsAction' : 'waiting');
			}
		}
		parts.push(
			JSON.stringify([
				entry.clientId,
				entry.state,
				entry.request.workoutData?.startedAt ? isoOf(entry.request.workoutData.startedAt) : null,
				entry.attempts,
				entry.fixTimes ?? false,
				[...new Set(exerciseNames)].sort()
			])
		);
	}
	return {
		fingerprint: parts.join('|'),
		stateByExerciseName,
		blockedNamesSet: new Set(stateByExerciseName.keys())
	};
}

function buildScope(userId: string | null, pageHomeWeightUnit: WeightUnit | null | undefined) {
	if (!userId || workoutRunes.editingWorkoutId !== null || workoutRunes.workoutData === null) return null;
	const clientId = workoutRunes.workoutData.clientId;
	if (!clientId) return null;
	const startedAt = new Date(workoutRunes.workoutData.startedAt);
	if (Number.isNaN(startedAt.getTime())) return null;
	const startedAtIso = isoOf(startedAt);
	const timeZone = browserTimeZone() ?? 'UTC';
	const localDayKey = dayKeyInTimeZone(timeZone)(startedAt);
	const todayDayKey = dayKeyInTimeZone(timeZone)(new Date());
	const unitHint = normalizeUnit(pageHomeWeightUnit ?? workoutRunes.workoutData.homeWeightUnit);
	const scopeKey = `${userId}|${clientId}|${startedAtIso}|${timeZone}|${localDayKey}|${todayDayKey}|${unitHint}`;
	return { userId, clientId, startedAt, startedAtIso, timeZone, localDayKey, todayDayKey, unitHint, scopeKey };
}

function buildAnnouncementText(parts: readonly AnnouncementPart[]): string {
	if (parts.length === 0) return '';
	const grouped = new Map<string, string[]>();
	for (const part of parts) {
		const list = grouped.get(part.exerciseName) ?? [];
		list.push(part.valueText);
		grouped.set(part.exerciseName, list);
	}
	const clauses = [...grouped.entries()].map(([name, texts]) => `${name}: ${texts.join(', ')}`);
	return `New record on ${clauses.join('; ')}`;
}

function formatAlertLabel(types: readonly PersonalRecordType[]): string {
	const lead = types[0];
	const extra = types.length - 1;
	return extra > 0 ? `New PR · ${RECORD_SHORT_LABELS[lead]} +${extra}` : `New PR · ${RECORD_SHORT_LABELS[lead]}`;
}

function createLiveRecords() {
	let activeUserId = $state<string | null>(null);
	let activePageHomeWeightUnit = $state<WeightUnit | null>(null);
	let status = $state<LiveRecordStatus>('idle');
	let snapshot = $state<ServerRecordSnapshot | null>(null);

	let requestSeq = 0;
	let inFlightKey: string | null = null;
	let lastHandledScopeKey: string | null = null;
	let lastHandledOutboxFingerprint: string | null = null;
	let lastWorkoutIdentity: string | null = null;
	let lastUnavailableReqKey: string | null = null;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	const autoRetryUsedForKey = new Set<string>();

	// Transient alert pills keyed by unique draft exercise name; auto-dismissed after ALERT_DURATION_MS
	const activeAlerts = new SvelteMap<string, ActiveRecordAlert>();
	const alertTimers = new Map<string, ReturnType<typeof setTimeout>>();
	let politeAnnouncement = $state('');
	let activeAnnouncementParts: AnnouncementPart[] = [];

	function cancelRetryTimer() {
		if (retryTimer !== null) {
			clearTimeout(retryTimer);
			retryTimer = null;
		}
	}

	function clearAlerts() {
		for (const timer of alertTimers.values()) clearTimeout(timer);
		alertTimers.clear();
		activeAlerts.clear();
		activeAnnouncementParts = [];
		politeAnnouncement = '';
	}

	function invalidateInMemory(keepAlerts = false) {
		requestSeq++;
		inFlightKey = null;
		lastUnavailableReqKey = null;
		cancelRetryTimer();
		snapshot = null;
		if (!keepAlerts) clearAlerts();
	}

	const currentScope = $derived(buildScope(activeUserId, activePageHomeWeightUnit));
	const outboxInfo = $derived.by(() => computeOutboxInfo());

	const activeSnapshot = $derived.by((): ServerRecordSnapshot | null => {
		const scope = currentScope;
		const snap = snapshot;
		if (!scope || !snap) return null;
		if (snap.scopeKey !== scope.scopeKey) return null;
		if (snap.outboxFingerprint !== outboxInfo.fingerprint) return null;
		return snap;
	});

	const draftBlockedNames = $derived.by((): string[] => {
		const exercises = workoutRunes.workoutExercises;
		if (!exercises || outboxInfo.blockedNamesSet.size === 0) return [];
		return [...new Set(exercises.map((ex) => ex.name).filter((name) => outboxInfo.blockedNamesSet.has(name)))];
	});

	const outboxBlockerState = $derived.by((): OutboxBlockerState => {
		let state: OutboxBlockerState = 'none';
		for (const name of draftBlockedNames) {
			const entryState = outboxInfo.stateByExerciseName.get(name);
			if (entryState === 'needsAction') return 'needsAction';
			if (entryState === 'waiting') state = 'waiting';
		}
		return state;
	});

	const homeWeightUnit = $derived<WeightUnit>(
		activeSnapshot?.homeWeightUnit ?? activePageHomeWeightUnit ?? workoutRunes.workoutData?.homeWeightUnit ?? 'KG'
	);

	const evaluation = $derived.by((): EvaluatedDraftRecordViews => {
		const scope = currentScope;
		const snap = activeSnapshot;
		const exercises = workoutRunes.workoutExercises;
		if (!scope || !snap || !exercises || !workoutRunes.workoutData) return EMPTY_EVAL;

		return evaluateDraftRecordViews({
			clientId: scope.clientId,
			startedAt: scope.startedAt,
			userBodyweightKg: workoutRunes.workoutData.userBodyweight ?? 0,
			exercises,
			measureOf: workoutRunes.measureOf,
			resolvedByName: snap.resolvedByName,
			homeWeightUnit: snap.homeWeightUnit,
			assistanceWeightSetIds: snap.assistanceWeightSetIds,
			profileInitialBests: snap.profileInitialBests,
			dashboardInitialBests: snap.dashboardInitialBests,
			recentWorkouts: snap.recentWorkouts,
			timeZone: scope.timeZone,
			serverNow: snap.serverNow,
			clientWorkoutSaved: snap.clientWorkoutSaved,
			dashboardWindow: snap.dashboardWindow,
			dashboardDays: snap.dashboardDays,
			dashboardUtcOffsetMinutes: snap.dashboardUtcOffsetMinutes,
			dashboardCutoffCovered: snap.dashboardCutoffCovered,
			blockedExerciseNames: outboxInfo.blockedNamesSet
		});
	});

	const summaryEntries = $derived<FinishRecordSummaryEntry[]>(evaluation.summaryEntries);
	const totalMedalCount = $derived<number>(evaluation.totalMedalCount);

	function exerciseKeyForDraft(draftExerciseIndex: number, snap: ServerRecordSnapshot): string {
		const ex = workoutRunes.workoutExercises?.[draftExerciseIndex];
		if (!ex) return '';
		const resolved = snap.resolvedByName.get(ex.name);
		if (resolved && resolved.exerciseId !== null) return `id:${resolved.exerciseId}`;
		return `id:__unsaved__:${ex.name}`;
	}

	function scheduleAlertPill(exerciseName: string, items: PersonalRecordItem[]) {
		const types = items.map((item) => item.type);
		const prevTimer = alertTimers.get(exerciseName);
		if (prevTimer) clearTimeout(prevTimer);

		activeAlerts.set(exerciseName, {
			exerciseName,
			leadType: types[0],
			extraCount: types.length - 1,
			label: formatAlertLabel(types),
			types,
			shownAt: Date.now()
		});

		const timer = setTimeout(() => {
			activeAlerts.delete(exerciseName);
			alertTimers.delete(exerciseName);
		}, ALERT_DURATION_MS);
		alertTimers.set(exerciseName, timer);
	}

	function reconcileAlertsAndLiveRegion(
		liveMap: Map<number, LiveExerciseMedalBucket>,
		exercises: readonly { name: string }[]
	) {
		const confirmedByName = new Map<string, LiveExerciseMedalBucket>();
		for (const [idx, bucket] of liveMap.entries()) {
			const ex = exercises[idx];
			if (ex) confirmedByName.set(ex.name, bucket);
		}

		// Retire or narrow any active pill whose exercise was removed or whose types are no longer confirmed
		for (const [exerciseName, alert] of [...activeAlerts.entries()]) {
			const bucket = confirmedByName.get(exerciseName);
			if (!bucket) {
				const timer = alertTimers.get(exerciseName);
				if (timer) clearTimeout(timer);
				alertTimers.delete(exerciseName);
				activeAlerts.delete(exerciseName);
				continue;
			}
			const confirmedTypes = new Set(bucket.allItems.map((item) => item.type));
			const remaining = alert.types.filter((t) => confirmedTypes.has(t));
			if (remaining.length === 0) {
				const timer = alertTimers.get(exerciseName);
				if (timer) clearTimeout(timer);
				alertTimers.delete(exerciseName);
				activeAlerts.delete(exerciseName);
			} else if (remaining.length !== alert.types.length) {
				activeAlerts.set(exerciseName, {
					...alert,
					leadType: remaining[0],
					extraCount: remaining.length - 1,
					label: formatAlertLabel(remaining),
					types: remaining
				});
			}
		}

		// Filter or clear politeAnnouncement when any previously announced exercise or type is no longer confirmed
		if (activeAnnouncementParts.length > 0) {
			const filtered = activeAnnouncementParts.filter((part) => {
				const bucket = confirmedByName.get(part.exerciseName);
				return bucket !== undefined && bucket.allItems.some((item) => item.type === part.type);
			});
			if (filtered.length !== activeAnnouncementParts.length) {
				activeAnnouncementParts = filtered;
				politeAnnouncement = buildAnnouncementText(filtered);
			}
		}
	}

	async function fetchSnapshot(
		scope: NonNullable<ReturnType<typeof buildScope>>,
		names: string[],
		outboxFp: string,
		isAutoRetry = false,
		preserveSnapshot = false,
		quietStatus = preserveSnapshot
	) {
		if (!browser || names.length === 0) {
			status = names.length === 0 ? 'idle' : status;
			return;
		}
		const sortedNames = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort();
		const reqKey = `${scope.scopeKey}|${outboxFp}|${sortedNames.join('\u0001')}`;
		const hasValidExisting =
			preserveSnapshot &&
			snapshot !== null &&
			snapshot.scopeKey === scope.scopeKey &&
			snapshot.outboxFingerprint === outboxFp;

		if (!isBrowserOnline()) {
			cancelRetryTimer();
			inFlightKey = null;
			lastUnavailableReqKey = reqKey;
			if (hasValidExisting) {
				status = quietStatus ? 'confirmed' : 'unavailable';
				return;
			}
			snapshot = null;
			status = 'unavailable';
			return;
		}

		if (!isAutoRetry && inFlightKey === reqKey) return;

		cancelRetryTimer();
		const seq = ++requestSeq;
		inFlightKey = reqKey;
		lastUnavailableReqKey = null;
		if (!hasValidExisting || !quietStatus) status = 'loading';

		const now = new Date();
		const dashboardWindow = personalRecordsWindow(now);
		const dashboardDays = personalRecordsDays(now);
		const dashboardUtcOffsetMinutes = now.getTimezoneOffset();

		let response: Awaited<ReturnType<ReturnType<typeof trpcSolo>['workouts']['recordBests']['query']>>;
		try {
			response = await trpcSolo().workouts.recordBests.query({
				exerciseNames: sortedNames,
				workoutStartedAt: scope.startedAt.toISOString(),
				timeZone: scope.timeZone,
				clientId: scope.clientId,
				dashboardFrom: dashboardWindow.from.toISOString(),
				dashboardTo: dashboardWindow.to.toISOString(),
				utcOffsetMinutes: dashboardUtcOffsetMinutes,
				days: dashboardDays.map((day) => ({ key: day.key, start: day.start.toISOString() }))
			});
		} catch {
			if (seq !== requestSeq) return;
			inFlightKey = null;
			if (!hasValidExisting) snapshot = null;
			if (isBrowserOnline() && !autoRetryUsedForKey.has(reqKey)) {
				autoRetryUsedForKey.add(reqKey);
				if (!hasValidExisting || !quietStatus) status = 'loading';
				retryTimer = setTimeout(() => {
					retryTimer = null;
					const latestScope = buildScope(activeUserId, activePageHomeWeightUnit);
					const latestOutbox = computeOutboxInfo();
					const latestExercises = workoutRunes.workoutExercises;
					if (!latestScope || !latestExercises) return;
					if (latestScope.scopeKey !== scope.scopeKey || latestOutbox.fingerprint !== outboxFp) return;
					void fetchSnapshot(latestScope, sortedNames, latestOutbox.fingerprint, true, preserveSnapshot, quietStatus);
				}, AUTO_RETRY_DELAY_MS);
				return;
			}
			lastUnavailableReqKey = reqKey;
			if (hasValidExisting) {
				status = quietStatus ? 'confirmed' : 'unavailable';
				return;
			}
			status = 'unavailable';
			return;
		}

		// Ignore late responses after scope change, outbox change, discard, or newer refresh
		if (seq !== requestSeq) return;
		inFlightKey = null;

		const latestScope = buildScope(activeUserId, activePageHomeWeightUnit);
		const latestOutbox = computeOutboxInfo();
		if (!latestScope || latestScope.scopeKey !== scope.scopeKey || latestOutbox.fingerprint !== outboxFp) return;

		snapshot = {
			scopeKey: scope.scopeKey,
			outboxFingerprint: outboxFp,
			loadedNames: new Set(sortedNames),
			homeWeightUnit: response.homeWeightUnit,
			assistanceWeightSetIds: new Set(response.assistanceWeightSetIds),
			serverNow: new Date(response.serverNow),
			clientWorkoutSaved: response.clientWorkoutSaved,
			dashboardCutoffCovered: response.dashboardCutoffCovered,
			resolvedByName: new Map(response.resolvedExercises),
			profileInitialBests: new Map(response.profileInitialBests),
			dashboardInitialBests: new Map(response.dashboardInitialBests),
			recentWorkouts: response.recentWorkouts,
			dashboardWindow,
			dashboardDays,
			dashboardUtcOffsetMinutes
		};
		status = 'confirmed';
	}

	function forceRevalidate(clearAutoRetry = true, preserveSnapshot = false, quietStatus = preserveSnapshot) {
		if (!browser) return;
		const scope = buildScope(activeUserId, activePageHomeWeightUnit);
		const exercises = workoutRunes.workoutExercises;
		if (!scope || !exercises) return;
		const uniqueNames = [...new Set(exercises.map((ex) => ex.name).filter(Boolean))];
		if (uniqueNames.length === 0) return;
		const outbox = computeOutboxInfo();
		if (clearAutoRetry) autoRetryUsedForKey.clear();
		if (preserveSnapshot) {
			requestSeq++;
			inFlightKey = null;
			lastUnavailableReqKey = null;
			cancelRetryTimer();
		} else {
			invalidateInMemory(false);
		}
		void fetchSnapshot(scope, uniqueNames, outbox.fingerprint, false, preserveSnapshot, quietStatus);
	}

	/**
	 * Call from an `$effect` in the workout manage layout so scope changes, outbox updates, newly added
	 * exercises, pill retirement, and combined simultaneous announcements stay in sync.
	 */
	function sync(userId: string | null, pageHomeWeightUnit?: WeightUnit | null) {
		if (!browser) return;
		const normalizedPageUnit = pageHomeWeightUnit ? normalizeUnit(pageHomeWeightUnit) : null;
		activeUserId = userId;
		activePageHomeWeightUnit = normalizedPageUnit;

		// Ensure live workouts always have a real clientId before querying
		if (
			userId &&
			workoutRunes.editingWorkoutId === null &&
			workoutRunes.workoutData &&
			!workoutRunes.workoutData.clientId
		) {
			untrack(() => {
				workoutRunes.ensureClientId();
			});
		}

		const scope = buildScope(userId, normalizedPageUnit);
		const exercises = workoutRunes.workoutExercises;
		const outbox = computeOutboxInfo();
		const evalResult = evaluation;

		if (!scope || !exercises) {
			untrack(() => {
				invalidateInMemory(false);
				lastHandledScopeKey = null;
				lastHandledOutboxFingerprint = null;
				lastWorkoutIdentity = null;
				status = 'idle';
			});
			return;
		}

		const uniqueNames = [...new Set(exercises.map((ex) => ex.name).filter(Boolean))];

		untrack(() => {
			const workoutIdentity = `${scope.userId}|${scope.clientId}`;
			const workoutChanged = lastWorkoutIdentity !== null && lastWorkoutIdentity !== workoutIdentity;
			const scopeChanged = lastHandledScopeKey !== null && lastHandledScopeKey !== scope.scopeKey;
			const outboxChanged =
				lastHandledOutboxFingerprint !== null && lastHandledOutboxFingerprint !== outbox.fingerprint;

			lastWorkoutIdentity = workoutIdentity;
			lastHandledScopeKey = scope.scopeKey;
			lastHandledOutboxFingerprint = outbox.fingerprint;

			if (workoutChanged) {
				autoRetryUsedForKey.clear();
				invalidateInMemory(false);
				if (workoutRunes.liveRecordAnnounced && workoutRunes.liveRecordAnnounced.clientId !== scope.clientId) {
					workoutRunes.liveRecordAnnounced = null;
				}
			} else if (scopeChanged || outboxChanged) {
				autoRetryUsedForKey.clear();
				invalidateInMemory(false);
			}

			if (uniqueNames.length === 0) {
				clearAlerts();
				status = 'idle';
				return;
			}

			const curSnap = snapshot;
			const validSnap =
				curSnap !== null && curSnap.scopeKey === scope.scopeKey && curSnap.outboxFingerprint === outbox.fingerprint;
			const hasMissingNames = !validSnap || uniqueNames.some((n) => !curSnap.loadedNames.has(n));
			const sortedNames = [...uniqueNames].sort();
			const reqKey = `${scope.scopeKey}|${outbox.fingerprint}|${sortedNames.join('\u0001')}`;

			if (hasMissingNames) {
				if (lastUnavailableReqKey === reqKey && !scopeChanged && !outboxChanged && !workoutChanged) {
					if (validSnap) reconcileAlertsAndLiveRegion(evalResult.liveByExerciseIndex, exercises);
					return;
				}
				if (validSnap) reconcileAlertsAndLiveRegion(evalResult.liveByExerciseIndex, exercises);
				void fetchSnapshot(scope, sortedNames, outbox.fingerprint, false, validSnap, validSnap);
				return;
			}

			// Reconcile existing pills & polite live region against currently confirmed records
			reconcileAlertsAndLiveRegion(evalResult.liveByExerciseIndex, exercises);

			// Collect ALL newly qualifying exercise alerts in this single sync pass so simultaneous
			// records combine into one polite announcement without overwriting each other.
			if (!evalResult.alreadySaved && evalResult.liveByExerciseIndex.size > 0) {
				const existingAnnounced = workoutRunes.liveRecordAnnounced;
				const announcedForThisWorkout =
					existingAnnounced &&
					existingAnnounced.userId === scope.userId &&
					existingAnnounced.clientId === scope.clientId
						? existingAnnounced.keys
						: [];
				const announcedSet = new Set(announcedForThisWorkout);
				const newlyTriggered: {
					exerciseName: string;
					freshItems: PersonalRecordItem[];
					distanceUnit: DistanceUnit;
				}[] = [];
				let addedAnyKey = false;

				for (const [draftIdx, bucket] of [...evalResult.liveByExerciseIndex.entries()].sort((a, b) => a[0] - b[0])) {
					const ex = exercises[draftIdx];
					if (!ex) continue;
					const exKey = exerciseKeyForDraft(draftIdx, curSnap);
					const freshItems = bucket.allItems.filter(
						(item) =>
							!announcedSet.has(announcedKey(exKey, item.type)) && !announcedSet.has(announcedKey(ex.name, item.type))
					);
					if (freshItems.length === 0) continue;
					for (const item of freshItems) {
						announcedSet.add(announcedKey(exKey, item.type));
						addedAnyKey = true;
					}
					newlyTriggered.push({
						exerciseName: ex.name,
						freshItems,
						distanceUnit: bucket.distanceUnit
					});
				}

				if (newlyTriggered.length > 0) {
					const newParts: AnnouncementPart[] = [];
					for (const trig of newlyTriggered) {
						scheduleAlertPill(trig.exerciseName, trig.freshItems);
						for (const item of trig.freshItems) {
							newParts.push({
								exerciseName: trig.exerciseName,
								type: item.type,
								valueText: formatPersonalRecordItem(item, curSnap.homeWeightUnit, trig.distanceUnit, true).valueText
							});
						}
					}
					activeAnnouncementParts = newParts;
					politeAnnouncement = buildAnnouncementText(newParts);
				}

				if (addedAnyKey) {
					workoutRunes.liveRecordAnnounced = {
						userId: scope.userId,
						clientId: scope.clientId,
						keys: [...announcedSet]
					};
				}
			}
		});
	}

	function handleOnline() {
		forceRevalidate(true, true, true);
	}

	function handleFocus() {
		forceRevalidate(true, true, true);
	}

	function handleVisibilityChange() {
		if (!browser || document.visibilityState !== 'visible') return;
		forceRevalidate(true, true, true);
	}

	function handleStorage(event: StorageEvent) {
		if (!browser) return;
		if (event.key === OUTBOX_KEY || event.key === null) {
			workoutOutbox.load();
			forceRevalidate(true);
		}
	}

	return {
		sync,
		retry: () => forceRevalidate(true, true, false),
		revalidate: () => forceRevalidate(true),
		revalidateForFinish: () => forceRevalidate(true, true, false),
		invalidateForSubmit: () => {
			invalidateInMemory(false);
			status = 'idle';
		},
		handleOnline,
		handleFocus,
		handleVisibilityChange,
		handleStorage,
		get status() {
			return status;
		},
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
		get alreadySaved() {
			return evaluation.alreadySaved;
		},
		get outboxBlockerState() {
			return outboxBlockerState;
		},
		get blockedExerciseNames() {
			return draftBlockedNames;
		},
		get dashboardCutoffCovered() {
			return activeSnapshot?.dashboardCutoffCovered ?? true;
		},
		distanceUnitFor(exerciseIdx: number): DistanceUnit {
			return evaluation.distanceUnitByExerciseIndex.get(exerciseIdx) ?? 'KM';
		},
		setMedalsFor(exerciseIdx: number, setIndex: number): PersonalRecordItem[] {
			return evaluation.liveByExerciseIndex.get(exerciseIdx)?.setMedalsByIndex.get(setIndex) ?? [];
		},
		sessionMedalsFor(exerciseIdx: number): PersonalRecordItem[] {
			return evaluation.liveByExerciseIndex.get(exerciseIdx)?.sessionMedals ?? [];
		},
		alertFor(exerciseIdx: number): ActiveRecordAlert | null {
			const ex = workoutRunes.workoutExercises?.[exerciseIdx];
			if (!ex) return null;
			const alert = activeAlerts.get(ex.name);
			if (!alert || !evaluation.liveByExerciseIndex.has(exerciseIdx)) return null;
			return alert;
		}
	};
}

export const liveRecords = createLiveRecords();
