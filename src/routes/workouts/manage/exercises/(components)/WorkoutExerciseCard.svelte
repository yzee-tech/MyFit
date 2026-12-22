<script lang="ts">
	import { setTypeLabel } from '$lib/utils/setTypes';
	import { Badge } from '$lib/components/ui/badge';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import Separator from '$lib/components/ui/separator/separator.svelte';
	import { convertCamelCaseToNormal } from '$lib/utils';
	import { page } from '$app/stores';
	import {
		allSetsAtMaxReps,
		getNextWeightHint,
		switchExerciseUnit,
		type WorkoutExerciseInProgress,
		hintBaseAfterUnitSwitch,
		convertSuggestedLoads
	} from '$lib/utils/workoutUtils';
	import { availableWeightsFor, isAssistedExercise, machineSetOf, type WeightSetLike } from '$lib/utils/weightSets';
	import { convertWeight, isLevelUnit, roundWeight, unitLabel } from '$lib/utils/weightUnits';
	import { canWarmUp } from '$lib/utils/oneRepMax';
	import { intervalsLabel, isCardioMeasure } from '$lib/utils/measure';
	import { distanceUnitLabel } from '$lib/utils/distanceUnits';
	import { dragHandle } from 'svelte-dnd-action';
	import GripVertical from 'virtual:icons/lucide/grip-vertical';
	import MenuIcon from 'virtual:icons/lucide/menu';
	import EditIcon from 'virtual:icons/lucide/pencil';
	import ReplaceIcon from 'virtual:icons/lucide/replace';
	import DeleteIcon from 'virtual:icons/lucide/trash';
	import HistoryIcon from 'virtual:icons/lucide/history';
	import ChartIcon from 'virtual:icons/lucide/chart-no-axes-column-increasing';
	import { workoutRunes } from '../../workoutRunes.svelte';
	import { liveRecords } from '../../liveRecords.svelte';
	import RecordMedalIcon from '$lib/components/RecordMedalIcon.svelte';
	import * as Popover from '$lib/components/ui/popover';
	import { formatPersonalRecordItem, RECORD_SHORT_LABELS } from '$lib/utils/personalRecords';
	import CompareComponent from './CompareComponent.svelte';
	import SetsComponent from './SetsComponent.svelte';

	type PropsType = {
		readOnly?: boolean;
		idx: number;
		reordering?: boolean;
		comparing?: boolean;
		exercise: WorkoutExerciseInProgress;
	};

	let { readOnly, idx, reordering = false, comparing = false, exercise = $bindable() }: PropsType = $props();

	let isContextMenuOpen = $state(false);

	// Reps only: suggestions add reps, never weight, up to an optional cap
	let isRepsOnly = $derived(exercise.name in workoutRunes.repsOnly);
	// Cardio: intervals of time (and distance), repeated from last time; no weight, so no unit to switch
	let measure = $derived(workoutRunes.measureOf(exercise.name));
	let isCardio = $derived(isCardioMeasure(measure.measure));
	let maxReps = $derived(workoutRunes.repsOnly[exercise.name] ?? null);
	// About the suggestion: decided once every set has reps, so typing different reps doesn't change it
	let suggestionAtMaxReps: boolean | undefined = $state();
	$effect(() => {
		if (suggestionAtMaxReps !== undefined || readOnly || !isRepsOnly || exercise.sets.length === 0) return;
		if (exercise.sets.every((set) => set.skipped || set.reps !== undefined))
			suggestionAtMaxReps = allSetsAtMaxReps(exercise, maxReps);
	});
	let atMaxReps = $derived(suggestionAtMaxReps === true);
	// A blank workout counts sets only: the set type and reps are in ⋯ → Edit (none until it's loaded)
	let blankWorkout = $derived(
		workoutRunes.workoutData !== null &&
			!workoutRunes.workoutData.workoutOfMesocycle &&
			!workoutRunes.workoutData.routineName
	);

	// Weights this gym has for the exercise; when the next one is a big jump, say how to get there
	let weightSets: WeightSetLike[] = $derived($page.data.weightSets ?? []);
	let machine = $derived(machineSetOf(exercise.name, weightSets));
	let nextWeightHint = $derived(
		readOnly || isCardio
			? null
			: getNextWeightHint(
					exercise,
					availableWeightsFor(exercise, weightSets),
					workoutRunes.workoutData?.userBodyweight,
					isRepsOnly
				)
	);

	let setsComponent: SetsComponent | undefined = $state();

	function toggleUnit() {
		const oldSets = [...exercise.sets];
		const hadHintBase = exercise.sets.map((set) => set.hintBase !== undefined);
		const snapshot = $state.snapshot(exercise);
		const from = exercise.weightUnit ?? 'KG';
		const to = from === 'KG' ? 'LB' : 'KG';
		const switchUnit = (source: WorkoutExerciseInProgress) =>
			switchExerciseUnit(source, to, workoutRunes.workoutData?.userBodyweight ?? 0, weightSets, isRepsOnly);
		// Keep the visible conversion unchanged, including empty boxes.
		exercise = switchUnit(snapshot);
		exercise.sets.forEach((set, i) => {
			if (hadHintBase[i])
				set.hintBase = hintBaseAfterUnitSwitch(snapshot, i, set, to, workoutRunes.workoutData?.userBodyweight ?? 0);
		});
		// What a typed-over box brings back when it is emptied: the same weight in the new unit, as exact as the
		// other weights are shown
		exercise.sets = convertSuggestedLoads($state.snapshot(exercise.sets), (load) =>
			roundWeight(convertWeight(load, from, to))
		);
		// The switch made new set objects: who follows set 1 stays the same
		setsComponent?.carryFollowOver(oldSets, exercise.sets);
		workoutRunes.workoutExercises = workoutRunes.workoutExercises;
	}

	// The open ⋯ menu closes once its button is scrolled out of the exercise list: left open, it would stick to
	// the top of the screen. A small scroll that keeps the button in view (e.g. to show the whole menu) doesn't
	let card: HTMLElement | undefined = $state();
	let closedByScroll = false;
	$effect(() => {
		if (!isContextMenuOpen || !card) return;
		closedByScroll = false;
		const button = card.querySelector('[data-menu-trigger]');
		if (!button) return;
		// The boxes around it that scroll (the list can sit in more than one)
		const scrollers: HTMLElement[] = [];
		for (let el = card.parentElement; el; el = el.parentElement) {
			if (['auto', 'scroll'].includes(getComputedStyle(el).overflowY)) scrollers.push(el);
		}
		const closeOnceHidden = (e: Event) => {
			const shown = (e.currentTarget as HTMLElement).getBoundingClientRect();
			const { top, bottom } = button.getBoundingClientRect();
			if (top < shown.top || bottom > shown.bottom) {
				closedByScroll = true;
				isContextMenuOpen = false;
			}
		};
		scrollers.forEach((el) => el.addEventListener('scroll', closeOnceHidden, { passive: true }));
		return () => scrollers.forEach((el) => el.removeEventListener('scroll', closeOnceHidden));
	});

	// A closed menu gives the focus back to its button, and focusing the button scrolls the list back up to it:
	// after a scroll closed the menu that would undo the scroll. Every other way of closing keeps the focus return
	function focusAfterClose(button?: HTMLElement | null) {
		if (!closedByScroll) return button ?? null;
		closedByScroll = false;
		return null;
	}

	// A past workout: fix what was logged (the exercise itself, or sets); no planning for it
	let editingPast = $derived(workoutRunes.editingWorkoutId !== null);
	let prAlert = $derived(!readOnly && !editingPast && !reordering ? liveRecords.alertFor(exercise.name) : null);
	let sessionMedals = $derived(
		!readOnly && !editingPast && !reordering ? liveRecords.sessionMedalsFor(exercise.name) : []
	);
	let distanceUnit = $derived(liveRecords.distanceUnitFor(exercise.name));
	let sessionMedalAria = $derived(
		sessionMedals.length > 0
			? `New record: ${sessionMedals.map((item) => formatPersonalRecordItem(item, liveRecords.homeWeightUnit, distanceUnit, true).valueText).join(', ')}`
			: ''
	);
</script>

<div bind:this={card} class="flex flex-col gap-0.5 rounded-md border bg-card/50 p-2 backdrop-blur-sm">
	<div class="flex items-start gap-1">
		<div class="mr-auto flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
			<span class="min-w-0 break-words leading-snug">{exercise.name}</span>
			{#if prAlert}
				<span
					class="motion-safe:animate-in motion-safe:fade-in inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-amber-800 motion-safe:duration-200 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-300"
					data-testid="{exercise.name}-pr-alert"
				>
					<RecordMedalIcon class="h-4 w-4 shrink-0" variant="star" />
					<span class="whitespace-nowrap">{prAlert.label}</span>
				</span>
			{/if}
			{#if sessionMedals.length > 0}
				<Popover.Root>
					<Popover.Trigger asChild let:builder>
						<button
							use:builder.action
							{...builder}
							class="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-amber-800 hover:bg-amber-500/20 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25"
							aria-label={sessionMedalAria}
							data-testid="{exercise.name}-session-medal"
							type="button"
						>
							<RecordMedalIcon class="h-4 w-4 shrink-0" variant="star" />
							<span class="whitespace-nowrap">
								{sessionMedals.length === 1
									? RECORD_SHORT_LABELS[sessionMedals[0].type]
									: `${RECORD_SHORT_LABELS[sessionMedals[0].type]} +${sessionMedals.length - 1}`}
							</span>
						</button>
					</Popover.Trigger>
					<Popover.Content align="start" class="w-60 p-2.5">
						<p class="mb-1.5 text-xs font-semibold">New session record</p>
						<ul class="space-y-1 text-xs">
							{#each sessionMedals as item (item.type)}
								{@const fmt = formatPersonalRecordItem(item, liveRecords.homeWeightUnit, distanceUnit, true)}
								<li>
									<span class="font-medium">{fmt.valueText}</span>
									<span class="text-muted-foreground"> · prev {fmt.prevText}</span>
								</li>
							{/each}
						</ul>
					</Popover.Content>
				</Popover.Root>
			{/if}
		</div>
		{#if isLevelUnit(exercise.weightUnit)}
			<span
				class="mr-1 mt-0.5 shrink-0 rounded bg-secondary px-1.5 text-xs font-medium text-muted-foreground"
				data-testid="{exercise.name}-levels"
				title="Levels"
			>
				LVL
			</span>
		{:else if isCardio}
			{#if measure.distanceUnit}
				<span
					class="mr-1 mt-0.5 shrink-0 rounded bg-secondary px-1.5 text-xs font-medium text-muted-foreground"
					data-testid="{exercise.name}-distance-unit"
					title="Distances in this unit (set on the exercise)"
				>
					{distanceUnitLabel(measure.distanceUnit).toUpperCase()}
				</span>
			{/if}
		{:else if machine && !readOnly && !reordering}
			<!-- A machine shows its own unit: no switching -->
			<span
				class="mr-1 mt-0.5 shrink-0 rounded bg-secondary px-1.5 text-xs font-medium text-muted-foreground"
				data-testid="{exercise.name}-machine-unit"
				title="The machine's unit"
			>
				{unitLabel(exercise.weightUnit ?? 'KG').toUpperCase()}
			</span>
		{:else if !readOnly && !reordering}
			<button
				class="mr-1 mt-0.5 shrink-0 rounded border px-1.5 text-xs font-medium text-muted-foreground"
				aria-label="{exercise.name} unit: {unitLabel(exercise.weightUnit ?? 'KG')}, switch"
				data-testid="{exercise.name}-unit-toggle"
				onclick={toggleUnit}
				type="button"
			>
				<!-- Capitals, like the load column's header -->
				{unitLabel(exercise.weightUnit ?? 'KG').toUpperCase()}
			</button>
		{/if}
		{#if !readOnly}
			{#if reordering}
				<div class="mt-0.5 shrink-0" role="button" tabindex="0" use:dragHandle>
					<GripVertical />
				</div>
			{:else}
				<DropdownMenu.Root
					closeFocus={focusAfterClose}
					onOpenChange={(v) => (isContextMenuOpen = v)}
					open={isContextMenuOpen}
				>
					<DropdownMenu.Trigger asChild let:builder>
						<button
							use:builder.action
							{...builder}
							class="mt-0.5 shrink-0 px-0.5 py-0"
							data-testid="{exercise.name}-menu-button"
						>
							<MenuIcon class="h-4 w-4" />
						</button>
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end">
						<DropdownMenu.Group>
							{#if editingPast}
								<DropdownMenu.Item
									class="gap-2"
									onclick={() => {
										isContextMenuOpen = false;
										workoutRunes.replacingExerciseIdx = idx;
									}}
								>
									<ReplaceIcon /> Replace
								</DropdownMenu.Item>
							{:else}
								<DropdownMenu.Item
									class="gap-2"
									onclick={() => {
										isContextMenuOpen = false;
										workoutRunes.setEditingExercise(exercise);
									}}
								>
									<EditIcon /> Edit
								</DropdownMenu.Item>
								{#if canWarmUp(exercise, isRepsOnly, measure.measure, isAssistedExercise(exercise, weightSets))}
									<DropdownMenu.Item
										class="gap-2"
										onclick={() => {
											isContextMenuOpen = false;
											workoutRunes.openExerciseWarmupDialog(exercise);
										}}
									>
										<ChartIcon /> Warm up
									</DropdownMenu.Item>
								{/if}
							{/if}
							<DropdownMenu.Item class="gap-2" onclick={() => workoutRunes.openExerciseHistorySheet(exercise.name)}>
								<HistoryIcon /> History
							</DropdownMenu.Item>
							<DropdownMenu.Item
								class="gap-2 text-red-500"
								onclick={() => {
									workoutRunes.deleteExercise(idx);
									isContextMenuOpen = false;
								}}
							>
								<DeleteIcon /> Delete
							</DropdownMenu.Item>
						</DropdownMenu.Group>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
		{/if}
	</div>
	<div class="flex items-center gap-0.5">
		<span class="mr-auto text-sm lowercase text-muted-foreground" data-testid="{exercise.name}-summary">
			{#if isCardio}
				{intervalsLabel(exercise.sets.length)}
			{:else if blankWorkout}
				{exercise.sets.length} {exercise.sets.length === 1 ? 'set' : 'sets'}
			{:else}
				{exercise.sets.length}
				{setTypeLabel(exercise.setType)} sets of
				{exercise.repRangeStart} to {exercise.repRangeEnd} reps
			{/if}
		</span>
		{#if isRepsOnly}
			<Badge class="whitespace-nowrap" variant="outline">Reps only</Badge>
		{/if}
		{#if exercise.bodyweightFraction !== null && !isLevelUnit(exercise.weightUnit) && !isCardio}
			<Badge variant="outline">BW</Badge>
		{/if}
		<Badge class="whitespace-nowrap" variant="secondary">
			{exercise.targetMuscleGroup === 'Custom'
				? exercise.customMuscleGroup
				: convertCamelCaseToNormal(exercise.targetMuscleGroup)}
		</Badge>
	</div>
	{#if exercise.exerciseNote}
		<div class="mt-1 flex items-center bg-secondary px-1 py-0.5 text-sm" data-testid="{exercise.name}-exercise-note">
			{exercise.exerciseNote}
		</div>
	{/if}
	{#if exercise.note}
		<div class="mt-1 flex items-center bg-secondary/60 px-1 py-0.5 text-sm" data-testid="{exercise.name}-routine-note">
			{exercise.note}
		</div>
	{/if}
	{#if atMaxReps && !reordering}
		<div class="mt-1 rounded bg-secondary/60 px-1 py-0.5 text-sm" data-testid="{exercise.name}-at-max-reps">
			All sets at your max of {maxReps} reps — try a harder version or add weight.
		</div>
	{/if}
	{#if nextWeightHint && !reordering}
		<div class="mt-1 rounded bg-secondary/60 px-1 py-0.5 text-sm" data-testid="{exercise.name}-next-weight">
			Next weight: {nextWeightHint.nextWeight}
			{unitLabel(exercise.weightUnit ?? 'KG')}. About {nextWeightHint.moreReps} more {nextWeightHint.moreReps === 1
				? 'rep'
				: 'reps'} at {nextWeightHint.currentWeight}
			{unitLabel(exercise.weightUnit ?? 'KG')} first.
		</div>
	{/if}
	{#if exercise.sets.length > 0 && !reordering}
		<Separator class="my-1" />
		<!-- Comparing is about the work done: a run has no volume to compare -->
		{#if comparing && !isCardio}
			<CompareComponent {exercise} />
		{:else}
			<SetsComponent bind:this={setsComponent} repsOnly={isRepsOnly} bind:exercise />
		{/if}
	{/if}
</div>
