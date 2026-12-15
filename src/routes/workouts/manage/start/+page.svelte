<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { navigating, page } from '$app/stores';
	import ResponsiveDialog from '$lib/components/ResponsiveDialog.svelte';
	import Quotes from '$lib/components/settings/Quotes.svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import * as Card from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import Skeleton from '$lib/components/ui/skeleton/skeleton.svelte';
	import { Switch } from '$lib/components/ui/switch';
	import H3 from '$lib/components/ui/typography/H3.svelte';
	import { trpc } from '$lib/trpc/client.js';
	import type { RouterOutputs } from '$lib/trpc/router.js';
	import { cn, convertCamelCaseToNormal } from '$lib/utils.js';
	import {
		browserTimeZone,
		formatWeekEffort,
		getBlockWeekHere,
		isBlockPaused,
		isDeloadWeek,
		isPastPlannedWeeks,
		localDaysBetween
	} from '$lib/utils/workoutUtils';
	import { useNow } from '$lib/utils/useNow.svelte';
	import { TRPCClientError } from '@trpc/client';
	import { toast } from 'svelte-sonner';
	import LoaderCircle from 'virtual:icons/lucide/loader-circle';
	import { workoutRunes } from '../workoutRunes.svelte.js';
	import { exercisesLink } from '../exercisesLink';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import type { WeightUnit } from '$lib/utils/prismaEnums';
	import { fromKg, roundWeight, toKg, unitLabel } from '$lib/utils/weightUnits';
	import { pickableWeightSets, type WeightSetLike } from '$lib/utils/weightSets';
	import * as Select from '$lib/components/ui/select';
	import { workoutOutbox } from '$lib/workoutOutbox.svelte';

	type TodaysWorkoutData = RouterOutputs['workouts']['getTodaysWorkoutData'];
	type RoutineOption = NonNullable<TodaysWorkoutData['activeBlock']>['routines'][number];

	let { data } = $props();

	function formatLastDone(lastDoneAt: Date | string | null) {
		if (lastDoneAt === null) return 'Not done yet';
		const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
		const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(lastDoneAt))) / 86400000);
		if (days <= 0) return 'Done today';
		if (days === 1) return 'Done yesterday';
		return `Done ${days} days ago`;
	}

	function getMuscleGroups(routine: RoutineOption) {
		const muscleGroups = routine.workoutExercises.map((ex) => ex.customMuscleGroup ?? ex.targetMuscleGroup);
		return Array.from(new Set(muscleGroups));
	}

	const shouldShowQuote =
		data.userSettings.motivationalQuotesEnabled && data.userSettings.quotesDisplayModes.includes('PRE_WORKOUT');

	// A routine (the active block's, or with no block one of My routines) rather than a blank workout
	let useRoutine = $state(false);
	let workoutData = $state<TodaysWorkoutData | 'loading'>('loading');
	let selectedRoutineName: string | null = $state(null);
	// Bodyweight is typed in the home unit and kept in kg
	const homeWeightUnit: WeightUnit = $page.data.homeWeightUnit ?? 'KG';
	const toHomeUnit = (kg: number | null | undefined) =>
		typeof kg === 'number' ? roundWeight(fromKg(kg, homeWeightUnit)) : null;
	let userBodyweight: null | number = $state(toHomeUnit(workoutRunes.workoutData?.userBodyweight));
	let userBodyweightKg = $derived(typeof userBodyweight === 'number' ? toKg(userBodyweight, homeWeightUnit) : null);
	// For routines set to "ask each time": this gym's unit, and the weights it has
	let sessionWeightUnit: WeightUnit = $state(homeWeightUnit);
	let sessionWeightSetId: string | null = $state(null);
	const weightSets: WeightSetLike[] = $page.data.weightSets ?? [];
	// A gym's weights: a machine's own levels or weights belong to its exercise, not to the gym
	let sessionWeightSetOptions = $derived(
		pickableWeightSets(weightSets).filter((weightSet) => weightSet.unit === sessionWeightUnit)
	);
	let sessionWeightSet = $derived(sessionWeightSetOptions.find((weightSet) => weightSet.id === sessionWeightSetId));
	let switchRoutineDialogOpen = $state(false);
	// A workout already started: this page then sets it up again rather than starting another
	let inProgress = $derived(
		workoutRunes.editingWorkoutId === null &&
			workoutRunes.workoutData !== null &&
			workoutRunes.workoutExercises !== null
	);
	let inProgressRoutineName = $derived(
		workoutRunes.workoutData?.routineName ?? workoutRunes.workoutData?.workoutOfMesocycle?.splitDayName ?? null
	);
	let inProgressName = $derived(inProgressRoutineName ?? 'the blank workout');
	let finishingBlock = $state(false);
	let extendingBlock = $state(false);
	let takeItEasy = $state(true);

	let activeBlock = $derived(workoutData === 'loading' ? undefined : workoutData.activeBlock);
	// The week is counted on the phone (its clock and timezone), so null until the page is up
	const now = useNow();
	let weekNumber = $derived(
		activeBlock?.mesocycle.startDate && now.value
			? getBlockWeekHere(activeBlock.mesocycle.startDate, now.value, activeBlock.mesocycle.pauses)
			: null
	);
	// A paused block's week stands still and its routines are done as ordinary workouts
	let blockPaused = $derived(activeBlock !== undefined && isBlockPaused(activeBlock.mesocycle.pauses));
	// Whether this workout's lifts are used for progression: on, unless the block is paused (it can be flipped)
	let countsForProgression = $state(true);
	let blockFinished = $derived(activeBlock !== undefined && weekNumber !== null && weekNumber > activeBlock.totalWeeks);
	// A block past its planned weeks is paused where its plan ended, on the phone's days (the page's own load
	// doesn't know them). One request does both the pausing and the reading, and what it answers is put on the page
	// itself (not left to the page's streamed load, which can land later): until then the page may show the block
	// unpaused, and a Finish sent from it would name the wrong pause
	let reconcileTried = false;
	let settleState = $state<'idle' | 'settling' | 'ready' | 'error'>('idle');
	let settleRun = 0;
	async function settleBlock() {
		const run = ++settleRun;
		settleState = 'settling';
		try {
			const fresh = await trpc().workouts.getTodaysWorkoutData.query({ timeZone: browserTimeZone() });
			if (run !== settleRun) return;
			// A workout being edited meanwhile keeps the page as it is; the card is not shown then, so nothing waits
			if (workoutRunes.editingWorkoutId !== null) {
				settleState = 'idle';
				return;
			}
			applyPayload(fresh);
			settleState = 'ready';
		} catch {
			// Never a false ready: Finish stays off and the person can try again
			if (run === settleRun) settleState = 'error';
		}
	}
	let finishNotReady = $derived(
		activeBlock !== undefined &&
			blockFinished &&
			!blockPaused &&
			settleState !== 'ready' &&
			workoutRunes.editingWorkoutId === null
	);
	$effect(() => {
		if (reconcileTried || workoutRunes.editingWorkoutId !== null || !activeBlock?.mesocycle.startDate) return;
		if (blockPaused || !now.value) return;
		const { mesocycle, totalWeeks } = activeBlock;
		if (!isPastPlannedWeeks(mesocycle.startDate!, now.value, browserTimeZone(), mesocycle.pauses, totalWeeks)) return;
		reconcileTried = true;
		settleBlock();
	});
	// The block's routines, else (no block) My routines
	let routines: RoutineOption[] = $derived(
		workoutData === 'loading' ? [] : (workoutData.activeBlock?.routines ?? workoutData.myRoutines ?? [])
	);
	let selectedRoutine = $derived(routines.find((routine) => routine.name === selectedRoutineName));
	let sameAsInProgress = $derived((useRoutine ? selectedRoutineName : null) === inProgressRoutineName);
	let switchToName = $derived(useRoutine && selectedRoutine ? selectedRoutine.name : 'a blank workout');
	let deloadWeek = $derived(
		activeBlock && !blockPaused && weekNumber !== null
			? isDeloadWeek(activeBlock.mesocycle.weeklyRIR, weekNumber)
			: false
	);
	// Days since the last workout are counted on the phone, like the week; null until the page is up
	let welcomeBackDays = $derived.by(() => {
		if (workoutData === 'loading' || !workoutData.welcomeBackCheck || !now.value) return null;
		const { lastWorkoutStartedAt, afterDays } = workoutData.welcomeBackCheck;
		const days = localDaysBetween(lastWorkoutStartedAt, now.value, browserTimeZone());
		return days >= afterDays ? days : null;
	});
	let canStart = $derived(userBodyweight !== null && (!useRoutine || selectedRoutine !== undefined));

	// Set when the person themselves moves the progression switch (a click or a key on it), never by the page
	let countsChosen = false;
	/**
	 * Every payload the page shows goes through here, the streamed one and the one read after the automatic pause. The
	 * progression switch is only ever set here until the person moves it, and what they last chose wins over anything
	 * else: until then a workout in progress shows the choice it was stored with, and any other follows the block (off
	 * while it is paused)
	 */
	function applyPayload(payload: TodaysWorkoutData) {
		workoutData = payload;
		if (countsChosen) return;
		countsForProgression = inProgress
			? (workoutRunes.workoutData?.countsForProgression ?? true)
			: !isBlockPaused(payload.activeBlock?.mesocycle.pauses);
	}

	$effect(() => {
		data.workoutData.then((data) => {
			const payload = workoutRunes.editingWorkoutId === null ? data : (workoutRunes.workoutData as TodaysWorkoutData);
			applyPayload(payload);

			userBodyweight = userBodyweight ?? toHomeUnit(payload.userBodyweight);
			const options = payload.activeBlock?.routines ?? payload.myRoutines ?? [];
			if (payload.activeBlock !== undefined || options.length > 0) useRoutine = true;
			// Back from a workout in progress: it stays picked
			if (inProgress) {
				useRoutine = options.some((routine) => routine.name === inProgressRoutineName);
				selectedRoutineName = useRoutine ? inProgressRoutineName : null;
			}
		});
	});

	function buildWorkoutData(): TodaysWorkoutData | null {
		if (workoutData === 'loading') return null;
		const { activeBlock, myRoutines, ...rest } = workoutData;
		if (!useRoutine || !selectedRoutine) {
			return { ...rest, workoutExercises: [], workoutOfMesocycle: undefined, routineName: null, countsForProgression };
		}
		// No block, or a paused one: a routine of My routines, and the workout isn't part of any block
		if (!activeBlock || blockPaused) {
			return {
				...rest,
				workoutExercises: selectedRoutine.workoutExercises,
				workoutOfMesocycle: undefined,
				routineName: selectedRoutine.name,
				countsForProgression
			};
		}
		return {
			...rest,
			countsForProgression,
			workoutExercises: selectedRoutine.workoutExercises,
			routineName: selectedRoutine.name,
			workoutOfMesocycle: {
				mesocycle: activeBlock.mesocycle,
				cycleNumber: weekNumber ?? getBlockWeekHere(activeBlock.mesocycle.startDate!),
				splitDayName: selectedRoutine.name
			}
		};
	}

	// Editing a past workout has no start step: its details are on its list of exercises
	$effect(() => {
		if (workoutRunes.editingWorkoutId !== null) goto('./exercises?editing', { replaceState: true });
	});

	async function startWorkout(fromDialog = false, mode: 'keepCurrent' | 'overwrite' = 'overwrite') {
		// A past workout being edited is not replaced from here (the redirect to it may not have run yet)
		if (workoutRunes.editingWorkoutId !== null) return;
		// A workout in progress carries on; only picking a different routine starts over (after asking)
		if (inProgress && !fromDialog) {
			if (!sameAsInProgress) {
				switchRoutineDialogOpen = true;
				return;
			}
			mode = 'keepCurrent';
			if (workoutRunes.workoutData && userBodyweightKg !== null)
				workoutRunes.workoutData.userBodyweight = userBodyweightKg;
		}
		switchRoutineDialogOpen = false;

		// A workout saved with no signal and still waiting goes first, so today's suggestions include it. If it
		// can't be sent now, the person is told and starts anyway
		if (mode === 'overwrite' && workoutOutbox.entries.length > 0) {
			if (workoutOutbox.waiting.length > 0) await workoutOutbox.send('beforeStart');
			if (workoutOutbox.entries.length > 0) {
				toast.warning("Your last workout hasn't been sent, so today's suggestions don't include it");
			}
		}

		const newWorkoutData = buildWorkoutData();
		if (newWorkoutData === null) return;
		newWorkoutData.userBodyweight = userBodyweightKg;
		const askForUnit = useRoutine && selectedRoutine?.weightUnit === 'ASK';
		newWorkoutData.sessionWeightUnit = askForUnit || !useRoutine ? sessionWeightUnit : undefined;
		newWorkoutData.sessionWeightSetId = askForUnit || !useRoutine ? sessionWeightSet?.id : undefined;

		if (mode === 'overwrite') {
			// A new workout starts now. Resuming one (keepCurrent) never moves its start
			newWorkoutData.startedAt = new Date();
			// All of the old workout's saved state goes (a failed load, reps-only marks...), not only some of it
			workoutRunes.resetStores();
			workoutRunes.workoutData = newWorkoutData;
		} else if (workoutRunes.workoutData === null) {
			workoutRunes.workoutData = newWorkoutData;
		} else {
			// Continue keeps the workout's start and exercises, but takes the progression choice shown here
			workoutRunes.workoutData.countsForProgression = newWorkoutData.countsForProgression;
		}
		workoutRunes.saveStoresToLocalStorage();

		goto(
			exercisesLink(workoutRunes.workoutData, {
				userBodyweightKg,
				keepCurrent: mode === 'keepCurrent',
				welcomeBack: Boolean(welcomeBackDays !== null && takeItEasy && !deloadWeek)
			})
		);
	}

	async function finishBlock() {
		if (!activeBlock) return;
		finishingBlock = true;
		const { mesocycle } = activeBlock;
		const openPauseId = mesocycle.pauses.find((pause) => pause.resumedAt === null)?.id ?? null;
		try {
			const { message } = await trpc().mesocycles.progressToNextStage.mutate({
				id: mesocycle.id,
				startDate: mesocycle.startDate,
				endDate: null,
				// Only the pause this screen shows open (none, if it shows none) is ended with the block
				openPauseId,
				timeZone: browserTimeZone()
			});
			toast.success(message);
			await invalidate('workouts:start');
			await goto(`/mesocycles/${mesocycle.id}?completion`);
		} catch (error) {
			// Changed elsewhere since this screen loaded: say so, and show the block as it is now
			if (error instanceof TRPCClientError) {
				toast.error(error.message);
				await invalidate('workouts:start');
			}
		} finally {
			finishingBlock = false;
		}
	}

	// Extend: open the block in its editor (it loads the block as it is now)
	async function extendBlock() {
		if (!activeBlock) return;
		extendingBlock = true;
		try {
			await goto(`/mesocycles/${activeBlock.mesocycle.id}/edit`);
		} finally {
			extendingBlock = false;
		}
	}
</script>

<H3>Start workout</H3>

{#if shouldShowQuote}
	<Quotes mode="PRE_WORKOUT" class="mb-1" />
{/if}

{#if workoutData === 'loading'}
	<Skeleton class="mb-1 h-14 w-full rounded-lg border border-opacity-0" />
	<Skeleton class="mb-1 h-[96px] w-full" />
	<Skeleton class="h-[166px] w-full" />
{:else}
	{#snippet inlineStartControls(showGymControls: boolean)}
		{#if showGymControls}
			<div class="mx-4 border-t"></div>
			<div class="flex flex-col gap-3.5 px-4 pt-3.5">
				<div class="flex items-center justify-between gap-4">
					<span class="text-sm font-medium" id="session-unit-label">This gym uses</span>
					<ToggleGroup.Root
						aria-labelledby="session-unit-label"
						class="gap-0 overflow-hidden rounded-md border"
						onValueChange={(value) => {
							if (value === 'KG' || value === 'LB') sessionWeightUnit = value;
						}}
						type="single"
						value={sessionWeightUnit}
					>
						<ToggleGroup.Item
							aria-label="Kilograms"
							class="h-8 rounded-none px-3.5 text-muted-foreground data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
							value="KG">kg</ToggleGroup.Item
						>
						<ToggleGroup.Item
							aria-label="Pounds"
							class="h-8 rounded-none border-l px-3.5 text-muted-foreground data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
							value="LB">lb</ToggleGroup.Item
						>
					</ToggleGroup.Root>
				</div>
				<div class="flex flex-col gap-1.5">
					<span class="text-sm font-medium">Weights here</span>
					{#key sessionWeightUnit}
						<Select.Root
							onSelectedChange={(v) => (sessionWeightSetId = v?.value || null)}
							selected={sessionWeightSet
								? { value: sessionWeightSet.id, label: sessionWeightSet.name }
								: { value: '', label: 'Standard steps' }}
						>
							<Select.Trigger aria-label="Weights here" class="w-full">
								<Select.Value placeholder="Standard steps" />
							</Select.Trigger>
							<Select.Content>
								<Select.Item label="Standard steps" value="" />
								{#each sessionWeightSetOptions as weightSet (weightSet.id)}
									<Select.Item label={weightSet.name} value={weightSet.id} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/key}
				</div>
			</div>
		{/if}
		<div class={cn('flex flex-col gap-3 px-4 pb-4', showGymControls ? 'pt-3.5' : 'pt-1')}>
			<div class="flex items-center justify-between gap-4">
				<div class="flex flex-col gap-1">
					<Label for="counts-for-progression">Counts toward progression</Label>
					<p class="text-sm text-muted-foreground" data-testid="counts-for-progression-help">
						{#if countsForProgression}
							Workout used to calculate weights and reps progression.
						{:else}
							Workout saved in history, but not used to calculate weights and reps progression.
							{#if blockPaused}Off since mesocycle is paused.{/if}
						{/if}
					</p>
				</div>
				<Switch
					id="counts-for-progression"
					name="counts-for-progression"
					bind:checked={countsForProgression}
					on:click={() => (countsChosen = true)}
				/>
			</div>
			<div class="flex flex-col gap-1.5">
				<Button class="w-full" type="submit" form="user-bodyweight-form" disabled={!canStart || $navigating !== null}>
					{#if $navigating}
						<LoaderCircle class="animate-spin" />
					{:else if inProgress && sameAsInProgress}
						Continue workout
					{:else}
						Next
					{/if}
				</Button>
				{#if userBodyweight === null}
					<label
						class="cursor-pointer text-center text-xs text-muted-foreground"
						data-testid="bodyweight-required-hint"
						for="user-bodyweight"
					>
						Add your bodyweight to continue
					</label>
				{/if}
			</div>
		</div>
	{/snippet}
	{#if activeBlock && blockFinished && workoutRunes.editingWorkoutId === null}
		<Card.Root class="mb-1">
			<Card.Header>
				<Card.Title>Block past its planned schedule</Card.Title>
				<Card.Description>
					All {activeBlock.totalWeeks} weeks of {activeBlock.mesocycle.name} are done{blockPaused
						? ', and it is paused'
						: ''}. Finish it to see how it went, then start a new one. If you want to keep going, extend it instead.
				</Card.Description>
			</Card.Header>
			<Card.Footer class="flex justify-end gap-1">
				<Button disabled={extendingBlock} onclick={extendBlock} variant="secondary">
					{#if extendingBlock}
						<LoaderCircle class="animate-spin" />
					{:else}
						Extend
					{/if}
				</Button>
				<Button disabled={finishingBlock || finishNotReady} onclick={finishBlock}>
					{#if finishingBlock}
						<LoaderCircle class="animate-spin" />
					{:else}
						Finish block
					{/if}
				</Button>
			</Card.Footer>
			{#if settleState === 'error' && finishNotReady}
				<div class="flex items-center justify-between gap-2 px-6 pb-4 text-sm" role="alert">
					<span>Couldn't check where its plan ended. Check your connection.</span>
					<Button onclick={settleBlock} size="sm" variant="secondary">Try again</Button>
				</div>
			{/if}
		</Card.Root>
	{/if}
	{#if workoutRunes.editingWorkoutId === null && activeBlock === undefined && routines.length === 0}
		<p class="mb-1 px-1 text-sm text-muted-foreground">
			No routines yet: you'll pick exercises as you go. Create routines in <a class="underline" href="/exercise-splits"
				>My routines</a
			>.
		</p>
	{/if}
	<form
		class="mb-1 flex w-full flex-col gap-1.5 rounded-lg border bg-card p-4"
		name="user-bodyweight-form"
		id="user-bodyweight-form"
		onsubmit={(e) => {
			e.preventDefault();
			if (!canStart || $navigating !== null) return;
			startWorkout();
		}}
	>
		<Label for="user-bodyweight">Bodyweight ({unitLabel(homeWeightUnit)})</Label>
		<Input id="user-bodyweight" placeholder="Type here" type="number" min={1} step={0.01} bind:value={userBodyweight} />
	</form>
	{#if useRoutine && activeBlock && workoutRunes.editingWorkoutId === null && deloadWeek}
		<Card.Root class="mb-1">
			<Card.Header>
				<Card.Title>Deload week</Card.Title>
				<Card.Description>
					Last time's weights (lighter where the reps are already low) with half the sets, stopping well short of
					failure. This week doesn't count as the baseline for your next workouts.
				</Card.Description>
			</Card.Header>
		</Card.Root>
	{:else if useRoutine && (activeBlock || routines.length > 0) && workoutRunes.editingWorkoutId === null && welcomeBackDays !== null}
		<div class="mb-1 flex items-center justify-between gap-4 rounded-lg border bg-card p-4">
			<div class="flex flex-col gap-1">
				<Label for="take-it-easy">Welcome back: take it easy today</Label>
				<p class="text-sm text-muted-foreground">
					It's been {welcomeBackDays} days. Suggestions are easier than last time: 1 extra rep in reserve, with fewer reps
					or a lighter weight.
				</p>
			</div>
			<Switch id="take-it-easy" name="take-it-easy" bind:checked={takeItEasy} />
		</div>
	{/if}
	{#if (activeBlock || routines.length > 0) && workoutRunes.editingWorkoutId === null}
		<div class="mb-1 flex items-baseline justify-between px-1">
			<span class="font-semibold">Pick a routine</span>
			{#if activeBlock && weekNumber !== null}
				<span class="text-sm text-muted-foreground" data-testid="start-week">
					{#if blockPaused}
						Week {weekNumber} - paused
					{:else}
						Week {Math.min(weekNumber, activeBlock.totalWeeks)} of {activeBlock.totalWeeks} · {formatWeekEffort(
							activeBlock.mesocycle.weeklyRIR,
							weekNumber
						)}
					{/if}
				</span>
			{/if}
		</div>
		{#if routines.length === 0}
			<p class="mb-1 px-1 text-sm text-muted-foreground">
				No routines yet: create them in <a class="underline" href="/exercise-splits">My routines</a>, or do a blank
				workout.
			</p>
		{/if}
		<div class="mb-1 flex flex-col gap-1" role="radiogroup" aria-label="Routine">
			<div
				class={cn('flex flex-col rounded-lg border border-dashed bg-card transition-colors', {
					'border-solid border-primary ring-1 ring-primary': !useRoutine
				})}
				data-testid="routine-card-blank"
			>
				<button
					class={cn('flex w-full flex-col gap-1 p-4 text-left', {
						'pb-3': !useRoutine
					})}
					aria-checked={!useRoutine}
					onclick={() => {
						useRoutine = false;
						selectedRoutineName = null;
					}}
					role="radio"
					type="button"
				>
					<span class="font-semibold">Blank workout</span>
					<span class="text-sm text-muted-foreground">Pick exercises as you go, e.g. with a trainer</span>
				</button>
				{#if !useRoutine}
					{@render inlineStartControls(true)}
				{/if}
			</div>
			{#each routines as routine (routine.name)}
				{@const selected = useRoutine && routine.name === selectedRoutineName}
				{@const muscleSummary = getMuscleGroups(routine).map(convertCamelCaseToNormal).filter(Boolean).join(' · ')}
				<div
					class={cn('flex min-w-0 flex-col rounded-lg border bg-card transition-colors', {
						'border-primary ring-1 ring-primary': selected
					})}
					data-testid="routine-option-card"
				>
					<button
						class={cn('flex w-full min-w-0 flex-col gap-1 p-4 text-left', {
							'pb-3': selected
						})}
						aria-checked={selected}
						onclick={() => {
							selectedRoutineName = routine.name;
							useRoutine = true;
						}}
						role="radio"
						type="button"
					>
						<div class="flex w-full items-baseline justify-between gap-2">
							<span class="font-semibold">{routine.name}</span>
							<span class="shrink-0 text-xs text-muted-foreground">{formatLastDone(routine.lastDoneAt)}</span>
						</div>
						{#if muscleSummary}
							<span
								class={cn(
									'w-full min-w-0 text-xs text-muted-foreground',
									selected ? 'whitespace-normal leading-relaxed [overflow-wrap:anywhere]' : 'truncate'
								)}
								data-testid="routine-card-muscles"
							>
								{muscleSummary}
							</span>
						{/if}
					</button>
					{#if selected}
						{@render inlineStartControls(routine.weightUnit === 'ASK')}
					{/if}
				</div>
			{/each}
		</div>
	{/if}
	{#if workoutRunes.editingWorkoutId === null && activeBlock === undefined && routines.length === 0}
		<div
			class="mb-1 flex flex-col rounded-lg border border-primary bg-card ring-1 ring-primary"
			data-testid="routine-card-blank"
		>
			<div class="flex flex-col gap-1 px-4 pb-3 pt-4">
				<span class="font-semibold">Blank workout</span>
				<span class="text-sm text-muted-foreground">Pick exercises as you go, e.g. with a trainer</span>
			</div>
			{@render inlineStartControls(true)}
		</div>
	{/if}
{/if}

<ResponsiveDialog title="Switch to {switchToName}?" bind:open={switchRoutineDialogOpen}>
	{#snippet description()}
		The sets you've entered for {inProgressName} will be cleared.
	{/snippet}
	<Button onclick={() => startWorkout(true, 'overwrite')} variant="destructive">Switch</Button>
</ResponsiveDialog>
