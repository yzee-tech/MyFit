<script lang="ts">
	import { page } from '$app/stores';
	import * as Card from '$lib/components/ui/card';
	import Skeleton from '$lib/components/ui/skeleton/skeleton.svelte';
	import H2 from '$lib/components/ui/typography/H2.svelte';
	import { trpcSolo } from '$lib/trpc/client';
	import type { ProfileRecords as ProfileRecordsData } from '$lib/utils/profileRecords';
	import { unitLabel } from '$lib/utils/weightUnits';
	import { browserTimeZone } from '$lib/utils/workoutUtils';
	import { workoutOutbox } from '$lib/workoutOutbox.svelte';
	import { onMount } from 'svelte';
	import ProfileRecords from './ProfileRecords.svelte';
	import WorkoutActivityGraph from './WorkoutActivityGraph.svelte';

	let { data } = $props();

	let recordsStatus = $state<'loading' | 'ready' | 'error'>('loading');
	let records = $state<ProfileRecordsData | null>(null);
	let refreshing = $state(false);
	let refreshFailed = $state(false);
	let mounted = $state(false);
	let lastSyncedCount = 0;
	let latestRequest = 0;

	async function loadRecords() {
		const mine = ++latestRequest;
		if (records !== null) {
			refreshing = true;
			refreshFailed = false;
		} else {
			recordsStatus = 'loading';
			refreshFailed = false;
		}
		try {
			const result = await trpcSolo().stats.profileRecords.query({ timeZone: browserTimeZone() });
			if (mine !== latestRequest) return;
			records = result;
			recordsStatus = 'ready';
			refreshing = false;
			refreshFailed = false;
		} catch {
			if (mine !== latestRequest) return;
			refreshing = false;
			if (records !== null) {
				refreshFailed = true;
			} else {
				recordsStatus = 'error';
			}
		}
	}

	onMount(() => {
		lastSyncedCount = workoutOutbox.sentCount;
		mounted = true;
		void loadRecords();
	});

	$effect(() => {
		const count = workoutOutbox.sentCount;
		if (!mounted || count === lastSyncedCount) return;
		lastSyncedCount = count;
		void loadRecords();
	});

	function formatCompactCount(num: number): string {
		if (!Number.isFinite(num)) return '—';
		const rounded = Math.round(num);
		if (rounded >= 1_000_000) {
			const m = rounded / 1_000_000;
			return `${m >= 10 ? m.toFixed(0) : Number(m.toFixed(1))}M`;
		}
		if (rounded >= 100_000) {
			return `${Math.round(rounded / 1000)}k`;
		}
		if (rounded >= 10_000) {
			return `${Number((rounded / 1000).toFixed(1))}k`;
		}
		return rounded.toLocaleString('en-US');
	}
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

<div class="mb-4 grid grid-cols-3 gap-2" data-testid="profile-totals">
	<Card.Root class="bg-background" data-testid="profile-total-workouts">
		<Card.Header class="flex p-3 pb-1">
			<Card.Title class="text-center text-xs font-medium text-muted-foreground">Workouts</Card.Title>
		</Card.Header>
		<Card.Content class="p-3 pt-0 text-center text-lg font-bold tabular-nums sm:text-2xl">
			{#if records}
				{formatCompactCount(records.totals.workouts)}
			{:else if recordsStatus === 'loading'}
				<Skeleton class="h-7 w-full" />
			{:else}
				<span class="text-muted-foreground">—</span>
			{/if}
		</Card.Content>
	</Card.Root>
	<Card.Root class="bg-background" data-testid="profile-total-volume">
		<Card.Header class="flex p-3 pb-1">
			<Card.Title class="text-center text-xs font-medium text-muted-foreground">Total volume</Card.Title>
		</Card.Header>
		<Card.Content class="p-3 pt-0 text-center text-lg font-bold tabular-nums sm:text-2xl">
			{#if records}
				{formatCompactCount(records.shelf.volume.total)} {unitLabel(records.homeWeightUnit)}
			{:else if recordsStatus === 'loading'}
				<Skeleton class="h-7 w-full" />
			{:else}
				<span class="text-muted-foreground">—</span>
			{/if}
		</Card.Content>
	</Card.Root>
	<Card.Root class="bg-background" data-testid="profile-total-reps">
		<Card.Header class="flex p-3 pb-1">
			<Card.Title class="text-center text-xs font-medium text-muted-foreground">Total reps</Card.Title>
		</Card.Header>
		<Card.Content class="p-3 pt-0 text-center text-lg font-bold tabular-nums sm:text-2xl">
			{#if records}
				{formatCompactCount(records.totals.reps)}
			{:else if recordsStatus === 'loading'}
				<Skeleton class="h-7 w-full" />
			{:else}
				<span class="text-muted-foreground">—</span>
			{/if}
		</Card.Content>
	</Card.Root>
</div>

{#await data.workoutsForGraph}
	<Skeleton class="mb-4 h-40 w-full" />
{:then workouts}
	<Card.Root class="mb-4 bg-background">
		<Card.Content class="p-4">
			<WorkoutActivityGraph {workouts} />
		</Card.Content>
	</Card.Root>
{/await}

<div class="mb-6">
	<ProfileRecords status={recordsStatus} {records} {refreshing} {refreshFailed} onRetry={loadRecords} />
</div>
