<script lang="ts">
	import { page } from '$app/stores';
	import GoldMedal from '$lib/components/GoldMedal.svelte';
	import LoadFailed from '$lib/components/LoadFailed.svelte';
	import * as Card from '$lib/components/ui/card';
	import Skeleton from '$lib/components/ui/skeleton/skeleton.svelte';
	import H2 from '$lib/components/ui/typography/H2.svelte';
	import { trpcSolo } from '$lib/trpc/client';
	import {
		RECORD_SHORT_LABELS,
		formatMilestoneThreshold,
		formatMilestoneToGo,
		formatPersonalRecordItem,
		formatRecordDay,
		type MilestoneType
	} from '$lib/utils/personalRecords';
	import type { ProfileRecords } from '$lib/utils/profileRecords';
	import { unitLabel } from '$lib/utils/weightUnits';
	import { browserTimeZone } from '$lib/utils/workoutUtils';
	import { onMount } from 'svelte';
	import ChevronRight from 'virtual:icons/lucide/chevron-right';
	import Trophy from 'virtual:icons/lucide/trophy';
	import WorkoutActivityGraph from './WorkoutActivityGraph.svelte';

	let { data } = $props();

	// The records, totals and milestones, from one read of the workouts started by now; asked from the phone so record
	// days are its own days, like the graph's
	let records = $state<ProfileRecords | null>(null);
	let failed = $state(false);
	let latestLoad = 0;

	async function loadRecords() {
		const mine = ++latestLoad;
		failed = false;
		try {
			const fresh = await trpcSolo().stats.profileRecords.query({ timeZone: browserTimeZone() });
			if (mine === latestLoad) records = fresh;
		} catch {
			if (mine === latestLoad) failed = true;
		}
	}
	onMount(() => void loadRecords());

	const SHELF: { counter: MilestoneType; label: string }[] = [
		{ counter: 'workouts', label: 'Workouts' },
		{ counter: 'volume', label: 'Total volume' },
		{ counter: 'reps', label: 'Total reps' }
	];

	/** Up to 9,999 in full, then 12.3k, 123k, 1.2M: a tile is a third of a phone's width */
	function formatNumber(num: number) {
		if (num >= 1_000_000) return (num / 1_000_000).toFixed(1) + 'M';
		if (num >= 100_000) return (num / 1000).toFixed(0) + 'k';
		if (num >= 10_000) return (num / 1000).toFixed(1) + 'k';
		return Math.round(num).toLocaleString('en-US');
	}

	const plural = (count: number, one: string, many: string) =>
		`${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
</script>

<H2>Profile</H2>

<div class="mb-4 flex flex-col gap-4">
	<div class="flex flex-col">
		<span class="text-sm text-muted-foreground">Email</span>
		<span>{$page.data.session?.user?.email}</span>
	</div>

	<div class="flex flex-col">
		<span class="text-sm text-muted-foreground">Username</span>
		<span>{$page.data.session?.user?.name}</span>
	</div>
</div>

{#if failed}
	<div class="mb-4">
		<LoadFailed what="your records" retry={() => void loadRecords()} />
	</div>
{:else}
	<ul class="mb-4 grid grid-cols-3 gap-2" data-testid="profile-totals">
		{#each SHELF as { counter, label }}
			<li class="min-w-0">
				<Card.Root class="h-full bg-background">
					<Card.Header class="flex p-3">
						<Card.Title class="text-center text-sm font-medium">{label}</Card.Title>
					</Card.Header>
					<Card.Content class="break-words p-3 pt-0 text-center text-xl font-bold">
						{#if records}
							{formatNumber(records.shelf[counter].total)}{#if counter === 'volume'}<span class="text-sm font-medium"
									>{` ${unitLabel(records.homeWeightUnit)}`}</span
								>{/if}
						{:else}
							<Skeleton class="h-7 w-full" />
						{/if}
					</Card.Content>
				</Card.Root>
			</li>
		{/each}
	</ul>
{/if}

{#await data.workoutsForGraph}
	<Skeleton class="h-40 w-full" />
{:then workouts}
	<Card.Root class="mb-4 bg-background">
		<Card.Content class="p-4">
			<WorkoutActivityGraph {workouts} />
		</Card.Content>
	</Card.Root>
{/await}

{#if records}
	{@const unit = records.homeWeightUnit}
	<section class="mb-6" aria-labelledby="profile-milestones">
		<h3 id="profile-milestones" class="mb-2 text-lg font-semibold tracking-tight">Milestones</h3>
		<div class="flex flex-col gap-3">
			{#each SHELF as { counter, label }}
				{@const shelf = records.shelf[counter]}
				<div class="rounded-lg border bg-card p-3">
					<div class="mb-1 text-sm font-medium">{label}</div>
					{#if shelf.earned.length > 0}
						<ul class="mb-2 flex flex-wrap gap-2">
							{#each shelf.earned as milestone}
								<li>
									<a
										href="/workouts/{encodeURIComponent(milestone.workoutId)}"
										class="flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-xs font-medium transition-colors hover:bg-muted/70"
									>
										<GoldMedal class="h-5 w-5 shrink-0" />
										{formatMilestoneThreshold(counter, milestone.threshold, unit)}
									</a>
								</li>
							{/each}
						</ul>
					{/if}
					<div class="text-xs text-muted-foreground">
						Next: {formatMilestoneThreshold(counter, shelf.next, unit)} · {formatMilestoneToGo(
							counter,
							shelf.total,
							shelf.next,
							unit
						)}
					</div>
				</div>
			{/each}
		</div>
	</section>

	<section class="mb-6" aria-labelledby="profile-records">
		<h3 id="profile-records" class="mb-2 flex items-center gap-2 text-lg font-semibold tracking-tight">
			<Trophy class="h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
			Personal records
		</h3>
		{#if records.groups.length === 0}
			<p class="muted-text-box">Your records will show here after your second workout of an exercise</p>
		{:else}
			<p class="mb-3 text-sm text-muted-foreground" data-testid="profile-trophy">
				{plural(records.trophy.medalCount, 'record', 'records')} across {plural(
					records.trophy.exerciseCount,
					'exercise',
					'exercises'
				)}{records.trophy.latestDayKey ? ` · latest ${formatRecordDay(records.trophy.latestDayKey)}` : ''}
			</p>
			<div class="flex flex-col gap-4">
				{#each records.groups as group (group.key)}
					{@const headingId = `profile-group-${group.key.replace(/[^A-Za-z0-9]/g, '-')}`}
					<section aria-labelledby={headingId} data-testid="profile-record-group">
						<h4 id={headingId} class="mb-2 text-sm font-semibold text-muted-foreground">{group.label}</h4>
						<div class="flex flex-col gap-2">
							{#each group.exercises as exercise (exercise.exerciseKey)}
								<div class="rounded-lg border bg-card">
									<a
										href="/stats?exercise={encodeURIComponent(exercise.name)}"
										class="flex items-center gap-2 px-3 py-2 transition-colors hover:bg-muted/50"
									>
										<span class="min-w-0 flex-1 break-words text-sm font-semibold">{exercise.name}</span>
										{#if exercise.archived}
											<span class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
												>Archived</span
											>
										{/if}
										<ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
									</a>
									<ul class="grid grid-cols-2 gap-2 px-3 pb-3 sm:grid-cols-3">
										{#each exercise.medals as medal (medal.type)}
											<li class="flex min-w-0 items-start gap-1.5 rounded-md bg-muted/50 p-2">
												<GoldMedal class="h-6 w-6 shrink-0" />
												<div class="min-w-0 text-xs leading-snug">
													<div class="text-muted-foreground">{RECORD_SHORT_LABELS[medal.type]}</div>
													<div class="break-words font-semibold">
														{formatPersonalRecordItem(medal.item, unit, exercise.distanceUnit, false).valueText}
													</div>
													<div class="text-muted-foreground">{formatRecordDay(medal.dayKey)}</div>
												</div>
											</li>
										{/each}
									</ul>
								</div>
							{/each}
						</div>
					</section>
				{/each}
			</div>
		{/if}
	</section>
{:else if !failed}
	<Skeleton class="mb-4 h-40 w-full" />
{/if}
