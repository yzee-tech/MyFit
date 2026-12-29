<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { goto, invalidate } from '$app/navigation';
	import { page } from '$app/stores';
	import Button from '$lib/components/ui/button/button.svelte';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as Tabs from '$lib/components/ui/tabs';
	import Textarea from '$lib/components/ui/textarea/textarea.svelte';
	import H3 from '$lib/components/ui/typography/H3.svelte';
	import { trpc } from '$lib/trpc/client';
	import type { RouterInputs } from '$lib/trpc/router';
	import { TRPCClientError } from '@trpc/client';
	import { toast } from 'svelte-sonner';
	import LoaderCircle from 'virtual:icons/lucide/loader-circle';
	import SetsPerMuscleChart from '$lib/components/charts/SetsPerMuscleChart.svelte';
	import { workoutRunes } from '../workoutRunes.svelte';
	import { buildWorkoutSaveData, saveWorkoutEdits } from '../saveWorkout';
	import WorkoutComparisonChart from './(components)/WorkoutComparisonChart.svelte';
	import EditWorkoutDetails from '../exercises/(components)/EditWorkoutDetails.svelte';
	import Quotes from '$lib/components/settings/Quotes.svelte';
	import { workoutOutbox, withTimeout } from '$lib/workoutOutbox.svelte';
	import { classifyFailure, outboxLabel, type OutboxRequest, type OutboxState } from '$lib/utils/outbox';
	import { keptScreen, keptToast, queueScreen } from '$lib/utils/finishScreen';
	import RecordMedalIcon from '$lib/components/RecordMedalIcon.svelte';
	import { formatPersonalRecordItem } from '$lib/utils/personalRecords';
	import ChevronDown from 'virtual:icons/lucide/chevron-down';
	import ChevronRight from 'virtual:icons/lucide/chevron-right';
	import { liveRecords } from '../liveRecords.svelte';

	let { data } = $props();

	let editing = $derived(workoutRunes.editingWorkoutId !== null);
	let savingWorkout = $state(false);
	let recordsPeekOpen = $state(false);
	let recordEntries = $derived(
		!editing && !savingWorkout && liveRecords.status === 'confirmed' ? liveRecords.summaryEntries : []
	);
	let totalNewRecords = $derived(
		!editing && !savingWorkout && liveRecords.status === 'confirmed' ? liveRecords.totalMedalCount : 0
	);
	let outboxBlockerState = $derived(!editing ? liveRecords.outboxBlockerState : 'none');
	let blockedNamesText = $derived(liveRecords.blockedExerciseNames.join(', '));
	let anyProfileOnly = $derived(recordEntries.some((e) => e.items.some((i) => i.onProfile && !i.onDashboard)));
	let anyDashboardOnly = $derived(recordEntries.some((e) => e.items.some((i) => !i.onProfile && i.onDashboard)));

	onMount(() => {
		if (!editing && workoutRunes.workoutData !== null) {
			liveRecords.revalidateForFinish();
		}
	});

	const shouldShowQuote =
		data.userSettings.motivationalQuotesEnabled && data.userSettings.quotesDisplayModes.includes('POST_WORKOUT');

	// Save was refused for a time too far ahead: the server's words (which time), with the date and time to fix here
	let timesToFix: string | null = $state(null);
	// The times that refusal was for: once the start or end changes, it is the last save's error, not this draft's
	let refusedTimes: string | null = $state(null);
	const timesKey = () =>
		JSON.stringify([
			workoutRunes.workoutData?.startedAt ?? null,
			workoutRunes.workoutData?.endedAt ?? null,
			workoutRunes.lastActivityAt
		]);
	let refusalIsOld = $derived(timesToFix !== null && refusedTimes !== timesKey());
	// The id of a workout just kept on the phone: this page then says so, and has no workout left to show
	let keptOnPhoneId: string | null = $state(null);
	// The toast that says what it waits for: dismissed once that changes, so it never sits under another heading
	const KEPT_TOAST = 'kept-on-phone';
	let keptToastState: OutboxState | null = null;
	// What became of it. Gone from the list is not proof it was sent (another tab can discard it, signing out clears
	// the list): "sent" when this tab's send was acknowledged, else only when the server has it under its id. Not
	// found is no proof either way (another tab's send can still be on its way), so the screen then claims nothing
	type KeptStatus = 'waiting' | 'checking' | 'sent' | 'unconfirmed';
	let keptStatus = $state<KeptStatus>('waiting');
	$effect(() => {
		const id = keptOnPhoneId;
		if (id === null || workoutOutbox.has(id)) return;
		toast.dismiss(KEPT_TOAST);
		if (workoutOutbox.wasAcknowledged(id)) {
			keptStatus = 'sent';
			return;
		}
		if (untrack(() => keptStatus) !== 'waiting') return;
		keptStatus = 'checking';
		// No answer by the send timeout counts as no answer, so the screen never stays on Checking
		withTimeout(trpc().workouts.findById.query(id))
			.then((workout) => (keptStatus = workout ? 'sent' : 'unconfirmed'))
			.catch(() => (keptStatus = 'unconfirmed'));
	});
	// Its entry, the active account's only (what the screen tells is limited to it)
	let keptEntry = $derived(workoutOutbox.entries.find((entry) => entry.clientId === keptOnPhoneId));
	$effect(() => {
		if (keptEntry && keptEntry.state !== keptToastState) toast.dismiss(KEPT_TOAST);
	});
	// What the screen says ($lib/utils/finishScreen has every case). Reloaded (or reopened), the page no longer knows
	// which workout it kept: it tells the active account's list as it is, without guessing which one was this
	let screen = $derived(
		keptOnPhoneId === null
			? queueScreen({
					waiting: workoutOutbox.entries.filter((entry) => entry.state === 'waiting').length,
					signIn: workoutOutbox.entries.filter((entry) => entry.state === 'signIn').length,
					refused: workoutOutbox.entries.filter((entry) => entry.state === 'refused').length
				})
			: keptScreen({
					confirmedSent: keptStatus === 'sent',
					onPhone: workoutOutbox.has(keptOnPhoneId),
					entry: keptEntry,
					lookup: keptStatus === 'unconfirmed' ? 'unconfirmed' : 'checking'
				})
	);
	// Signing in comes back here, where MyFit retries what waited for it
	const SIGN_IN_HREF = `/login?redirectTo=${encodeURIComponent('/workouts/manage/overview')}`;
	let workoutExercises = $derived(workoutRunes.workoutExercises ?? []);
	// No workout here (the page was reloaded after the workout was kept on the phone, or the app was closed in
	// between): nothing to show but where it is, and with nothing waiting either, a way back to the list
	let noWorkout = $derived(workoutRunes.workoutData === null);
	let showKept = $derived(keptOnPhoneId !== null || (noWorkout && workoutOutbox.entries.length > 0));

	function preProcessSetData() {
		if (workoutRunes.workoutData === null || workoutRunes.workoutExercises === null) return;
		savingWorkout = true;
		return buildWorkoutSaveData();
	}

	type CreateData = RouterInputs['workouts']['create'];

	async function saveWorkout() {
		if (savingWorkout) return;
		const claimedRecords = !editing ? totalNewRecords : 0;
		let createData;
		try {
			createData = preProcessSetData();
		} catch (error) {
			if (error instanceof Error) {
				toast.error('Failed to preprocess set data', { description: error.message });
			}
		}

		if (createData === undefined) {
			savingWorkout = false;
			return;
		}

		recordsPeekOpen = false;
		if (!editing) liveRecords.invalidateForSubmit();

		// A workout is a record of what was done: it never changes its routine (My routines does)
		await submitWorkout(createData, claimedRecords);
	}

	/**
	 * A new workout that couldn't be sent for want of a connection (or a lapsed sign-in): kept on the phone and
	 * sent when the app can. False when it must stay open instead: the server refused it, or the phone won't
	 * keep it (then nothing is cleared and the usual message shows)
	 */
	async function keepOnPhone(createData: CreateData, clientId: string, error: unknown) {
		const failure = classifyFailure(error);
		const session = $page.data.session as { user?: { id?: string }; userId?: string } | null | undefined;
		const userId = session?.user?.id ?? session?.userId;
		if (failure.kind === 'refused' || !userId) return false;
		// The end time is the phone's: fixed now, not when it is finally sent
		const { startedAt, endedAt } = createData.workoutData;
		const request = {
			...createData,
			clientId,
			workoutData: {
				...createData.workoutData,
				startedAt: new Date(startedAt ?? Date.now()).toISOString(),
				endedAt: new Date(endedAt ?? Date.now()).toISOString()
			}
		} as unknown as OutboxRequest;
		const added = workoutOutbox.add({
			clientId,
			userId,
			queuedAt: new Date().toISOString(),
			request,
			label: outboxLabel(request),
			state: failure.kind,
			attempts: 0,
			lastAttemptAt: null,
			lastError: failure.kind === 'signIn' ? failure.reason : null
		});
		if (!added) return false;
		// On the list first, then off the screen: it is never in neither place. This page stays (the Workouts list
		// needs the server, which a phone with no signal can't reach): it says where the workout is
		keptOnPhoneId = clientId;
		workoutRunes.resetStores();
		keptToastState = failure.kind;
		toast.success(keptToast(failure.kind), { id: KEPT_TOAST });
		return true;
	}

	async function submitWorkout(createData: CreateData, claimedRecords = 0) {
		savingWorkout = true;
		// The times this Save sends: a refusal is about these, even if the draft is changed before it comes back
		const submittedTimes = timesKey();
		try {
			let message;
			let reconciliationNote: string | undefined;
			// A new blank workout (e.g. with a trainer) can be kept as a routine
			let blankWorkoutId: string | null = null;
			if (workoutRunes.editingWorkoutId === null) {
				const clientId = workoutRunes.ensureClientId() ?? undefined;
				let created;
				try {
					created = await withTimeout(trpc().workouts.create.mutate({ ...createData, clientId }));
				} catch (error) {
					if (clientId && (await keepOnPhone(createData, clientId, error))) {
						savingWorkout = false;
						return;
					}
					throw error;
				}
				message = created.message;
				if (
					claimedRecords > 0 &&
					typeof created.committedNewRecords === 'number' &&
					created.committedNewRecords !== claimedRecords
				) {
					reconciliationNote =
						created.committedNewRecords === 0
							? 'Saved with no new personal records after checking your latest history.'
							: `${created.committedNewRecords} new ${created.committedNewRecords === 1 ? 'record' : 'records'} confirmed after checking your latest history.`;
				}
				const blank = !createData.workoutData.workoutOfMesocycle && !createData.workoutData.routineName;
				if (blank && createData.workoutExercises.length > 0) blankWorkoutId = created.workoutId;
			} else {
				message = await saveWorkoutEdits(createData);
			}
			if (blankWorkoutId) {
				const workoutId = blankWorkoutId;
				toast.success(message, {
					duration: 10000,
					...(reconciliationNote ? { description: reconciliationNote } : {}),
					action: { label: 'Save as routine', onClick: () => goto(`/workouts/${workoutId}?saveAsRoutine`) }
				});
			} else {
				toast.success(message, reconciliationNote ? { description: reconciliationNote } : undefined);
			}
			await invalidate('workouts:all');
			workoutRunes.resetStores();

			await goto('/workouts');
		} catch (error) {
			// Nothing is lost: the workout stays here to save again
			if (error instanceof TRPCClientError && error.data?.futureTime) {
				timesToFix = error.message;
				refusedTimes = submittedTimes;
			}
			toast.error(
				// The server's own words when it answered; a request that never got there has none worth showing
				error instanceof TRPCClientError && error.shape
					? error.message
					: "Couldn't save the workout, check your connection and try again"
			);
			if (!editing) liveRecords.revalidateForFinish();
		}
		savingWorkout = false;
	}
</script>

{#if showKept}
	<H3>{screen.heading}</H3>
	<div class="flex w-full flex-col gap-3 rounded-md border bg-card p-4" data-testid="saved-on-phone">
		<p>{screen.lines.join(' ')}</p>
		<div class="grid grid-cols-2 gap-1">
			{#if screen.sendNow}
				<Button disabled={workoutOutbox.sending} onclick={() => workoutOutbox.send('manual')} variant="secondary">
					Send now
				</Button>
			{/if}
			{#if screen.signIn}
				<!-- A full page load: already signed in (in another tab), the sign-in page comes straight back, and the app
					opening retries what waited for the sign-in, as it does after signing in -->
				<Button data-sveltekit-reload href={SIGN_IN_HREF} variant="secondary">Sign in</Button>
			{/if}
			<Button
				class={Number(screen.sendNow) + Number(screen.signIn) === 1 ? '' : 'col-span-2'}
				onclick={() => goto('/workouts')}>Back to workouts</Button
			>
		</div>
	</div>
{:else if !noWorkout}
	<H3>Overview</H3>

	{#if shouldShowQuote}
		<Quotes mode="POST_WORKOUT" class="mb-6" />
	{/if}

	<Tabs.Root class="w-full" value="progression">
		<Tabs.List class="grid grid-cols-2">
			<Tabs.Trigger value="progression">Progression</Tabs.Trigger>
			<Tabs.Trigger value="basic">Muscles</Tabs.Trigger>
		</Tabs.List>
		<Tabs.Content value="progression">
			{#if workoutRunes.previousWorkoutData && workoutRunes.workoutExercises && workoutRunes.workoutData?.userBodyweight}
				<WorkoutComparisonChart
					previousWorkoutData={workoutRunes.previousWorkoutData}
					currentWorkoutData={{
						exercises: workoutRunes.workoutExercises,
						userBodyweight: workoutRunes.workoutData.userBodyweight
					}}
				/>
			{:else}
				<div class="muted-text-box">No previous workout available to compare</div>
			{/if}
		</Tabs.Content>
		<Tabs.Content class="rounded-md border bg-card p-4" value="basic">
			<SetsPerMuscleChart
				exercises={workoutExercises.map((exercise) => ({
					...exercise,
					sets: exercise.sets.filter((set) => !set.skipped && set.reps !== undefined).length
				}))}
				label="Sets done"
			/>
		</Tabs.Content>
	</Tabs.Root>

	{#if !editing && outboxBlockerState !== 'none'}
		<div
			class="mt-4 w-full rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground"
			data-testid="finish-records-outbox-note"
		>
			{#if outboxBlockerState === 'needsAction'}
				Personal records for {blockedNamesText} aren't checked yet because an earlier workout was refused or needs action
				before sending. Saving still works.
			{:else}
				Personal records for {blockedNamesText} aren't checked yet while an earlier workout waits to send. Saving still works.
			{/if}
		</div>
	{/if}

	{#if !editing && liveRecords.status === 'loading'}
		<div
			class="mt-3 flex w-full items-center gap-2 rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground"
			data-testid="finish-records-loading"
		>
			<LoaderCircle class="h-4 w-4 shrink-0 animate-spin" />
			<span>Checking personal records…</span>
		</div>
	{:else if !editing && liveRecords.status === 'unavailable'}
		<div
			class="mt-3 flex w-full items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground"
			data-testid="finish-records-unavailable"
		>
			<span>Couldn't check personal records right now. Saving still works.</span>
			<Button data-testid="finish-records-retry" onclick={() => liveRecords.retry()} size="sm" variant="outline">
				Retry
			</Button>
		</div>
	{/if}

	{#if totalNewRecords > 0}
		<div class="mt-3 w-full rounded-md border bg-card" data-testid="finish-records-summary">
			<button
				class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
				aria-expanded={recordsPeekOpen}
				data-testid="finish-records-toggle"
				onclick={() => (recordsPeekOpen = !recordsPeekOpen)}
				type="button"
			>
				<RecordMedalIcon class="h-5 w-5 shrink-0" variant="star" />
				<span class="mr-auto font-medium">
					{totalNewRecords} new {totalNewRecords === 1 ? 'record' : 'records'}
				</span>
				<span class="flex items-center gap-0.5 text-xs font-medium text-muted-foreground">
					{recordsPeekOpen ? 'Hide' : 'Show'}
					{#if recordsPeekOpen}
						<ChevronDown class="h-4 w-4" />
					{:else}
						<ChevronRight class="h-4 w-4" />
					{/if}
				</span>
			</button>
			{#if recordsPeekOpen}
				<div class="border-t px-3 py-2" data-testid="finish-records-list">
					<ul class="space-y-2 text-sm">
						{#each recordEntries as entry (entry.exerciseKey)}
							<li>
								<p class="font-medium leading-snug">{entry.exerciseName}</p>
								<ul class="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
									{#each entry.items as entryItem (entryItem.item.type)}
										{@const fmt = formatPersonalRecordItem(
											entryItem.item,
											liveRecords.homeWeightUnit,
											entry.distanceUnit,
											true
										)}
										<li>
											<span class="font-medium text-foreground">{fmt.valueText}</span>
											<span> · prev {fmt.prevText}</span>
											{#if entryItem.onProfile && !entryItem.onDashboard}
												<span> · Profile only</span>
											{:else if !entryItem.onProfile && entryItem.onDashboard}
												<span> · Dashboard only</span>
											{/if}
										</li>
									{/each}
								</ul>
							</li>
						{/each}
					</ul>
					<p class="mt-2 border-t pt-1.5 text-xs text-muted-foreground">
						{#if !liveRecords.dashboardCutoffCovered}
							Based on your history. Dashboard 7-day view wasn't checked because this phone's clock is ahead of the
							server.
						{:else if anyProfileOnly && !anyDashboardOnly}
							Based on your history. Profile updates after you save.
						{:else if anyDashboardOnly && !anyProfileOnly}
							Based on your history. Dashboard updates after you save.
						{:else}
							Based on your history. Profile and Dashboard update after you save.
						{/if}
					</p>
				</div>
			{/if}
		</div>
	{/if}

	<div class="mt-4 flex w-full flex-col gap-1.5">
		<Label for="workout-note">Workout note</Label>
		<Textarea id="workout-note" placeholder="Type here (optional)" bind:value={workoutRunes.workoutData!.note}
		></Textarea>
	</div>

	{#if timesToFix}
		<div class="mt-4">
			{#if refusalIsOld}
				<p class="mb-2 text-sm text-muted-foreground" data-testid="times-to-fix">Last save's error: {timesToFix}</p>
			{:else}
				<p class="mb-2 text-sm text-destructive" data-testid="times-to-fix">{timesToFix}</p>
			{/if}
			<EditWorkoutDetails open />
		</div>
	{/if}

	<div class="mt-auto grid grid-cols-2 gap-1">
		<Button onclick={() => window.history.back()} variant="secondary">Previous</Button>
		<Button disabled={savingWorkout} onclick={saveWorkout}>
			{#if savingWorkout}
				<LoaderCircle class="animate-spin" />
			{:else}
				Save
			{/if}
		</Button>
	</div>
{:else}
	<H3>No workout here</H3>
	<div class="flex w-full flex-col gap-3 rounded-md border bg-card p-4" data-testid="no-workout-here">
		<p>There's no workout in progress to show. Your finished workouts are on the Workouts page.</p>
		<Button onclick={() => goto('/workouts')}>Back to workouts</Button>
	</div>
{/if}
