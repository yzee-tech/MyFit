<script lang="ts">
	import { untrack } from 'svelte';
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
	import { classifyFailure, outboxLabel, type OutboxRequest } from '$lib/utils/outbox';

	let { data } = $props();

	const shouldShowQuote =
		data.userSettings.motivationalQuotesEnabled && data.userSettings.quotesDisplayModes.includes('POST_WORKOUT');

	let savingWorkout = $state(false);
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
	// The toast that says it waits here: dismissed once it no longer does, so it never sits under another heading
	const KEPT_TOAST = 'kept-on-phone';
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
	let sentFromPhone = $derived(keptStatus === 'sent');
	let keptWaiting = $derived(keptOnPhoneId === null || workoutOutbox.has(keptOnPhoneId));
	// Still on the phone but refused when sent (its date, say): it won't be sent as it is, so the screen says why and
	// how to fix it, and offers no Send now (the same workout would be refused again)
	let keptRefused = $derived(workoutOutbox.refused.find((entry) => entry.clientId === keptOnPhoneId));
	// Reloaded (or reopened), the page no longer knows which workout it kept: it tells the queue as it is, without
	// guessing which one was this. A workout waiting to be sent goes by itself; a refused one, or one waiting for a
	// sign-in, needs the person
	let queueOnly = $derived(keptOnPhoneId === null);
	let sendableCount = $derived(workoutOutbox.entries.filter((entry) => entry.state === 'waiting').length);
	let attentionCount = $derived(workoutOutbox.entries.length - sendableCount);
	const workouts = (count: number) => `${count} ${count === 1 ? 'workout' : 'workouts'}`;
	let offerSend = $derived(queueOnly ? sendableCount > 0 : keptWaiting && !sentFromPhone && !keptRefused);
	$effect(() => {
		if (keptRefused) toast.dismiss(KEPT_TOAST);
	});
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
		let createData;
		try {
			createData = preProcessSetData();
		} catch (error) {
			if (error instanceof Error) {
				toast.error('Failed to preprocess set data', { description: error.message });
				navigator.clipboard.writeText(JSON.stringify(workoutRunes.workoutExercises));
				console.log(workoutRunes.workoutExercises);
			}
		}

		if (createData === undefined) {
			savingWorkout = false;
			return;
		}

		// A workout is a record of what was done: it never changes its routine (My routines does)
		await submitWorkout(createData);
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
		toast.success("Saved on this phone. It will be sent when you're back online.", { id: KEPT_TOAST });
		return true;
	}

	async function submitWorkout(createData: CreateData) {
		savingWorkout = true;
		// The times this Save sends: a refusal is about these, even if the draft is changed before it comes back
		const submittedTimes = timesKey();
		try {
			let message;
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
				const blank = !createData.workoutData.workoutOfMesocycle && !createData.workoutData.routineName;
				if (blank && createData.workoutExercises.length > 0) blankWorkoutId = created.workoutId;
			} else {
				message = await saveWorkoutEdits(createData);
			}
			if (blankWorkoutId) {
				const workoutId = blankWorkoutId;
				toast.success(message, {
					duration: 10000,
					action: { label: 'Save as routine', onClick: () => goto(`/workouts/${workoutId}?saveAsRoutine`) }
				});
			} else {
				toast.success(message);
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
		}
		savingWorkout = false;
	}
</script>

{#if showKept}
	<H3>
		{#if queueOnly}{sendableCount > 0 ? 'Saved on this phone' : "Couldn't be sent"}{:else if sentFromPhone}Workout sent{:else if keptRefused}Couldn't
			be sent{:else if keptWaiting}Saved on this phone{:else}No longer on this phone{/if}
	</H3>
	<div class="flex w-full flex-col gap-3 rounded-md border bg-card p-4" data-testid="saved-on-phone">
		<p>
			{#if queueOnly}
				{#if sendableCount > 0}
					{workouts(sendableCount)} kept on this phone will be sent when you're back online. Open MyFit then to send
					{sendableCount === 1 ? 'it' : 'them'}, or tap Send now.
				{/if}
				{#if attentionCount > 0}
					{sendableCount > 0 ? workouts(attentionCount) : `${workouts(attentionCount)} on this phone`}
					{attentionCount === 1 ? 'needs' : 'need'} your attention: {attentionCount === 1 ? 'it' : 'they'} won't be sent
					as {attentionCount === 1 ? 'it is' : 'they are'}. Open your Workouts list to fix or discard
					{attentionCount === 1 ? 'it' : 'them'}.
				{/if}
			{:else if sentFromPhone}
				It reached your account.
			{:else if keptRefused}
				{keptRefused.lastError ?? 'The server refused it.'}
				{#if keptRefused.fixTimes}
					It won't be sent until its date and time are fixed: on your Workouts list, tap Fix date and time.
				{:else}
					It won't be sent as it is. It stays on your Workouts list, where you can retry it or discard it.
				{/if}
			{:else if keptWaiting}
				Your workout is kept on this phone and will be sent when you're back online. Open MyFit then to send it, or tap
				Send now.
			{:else if keptStatus === 'unconfirmed'}
				This workout is no longer waiting on this phone. Check your Workouts list.
			{:else}
				Checking whether it reached your account…
			{/if}
		</p>
		<div class="grid grid-cols-2 gap-1">
			{#if offerSend}
				<Button disabled={workoutOutbox.sending} onclick={() => workoutOutbox.send('manual')} variant="secondary">
					Send now
				</Button>
			{/if}
			<Button class={offerSend ? '' : 'col-span-2'} onclick={() => goto('/workouts')}>Back to workouts</Button>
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
