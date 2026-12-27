<script lang="ts">
	import RecordMedalIcon from '$lib/components/RecordMedalIcon.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import Skeleton from '$lib/components/ui/skeleton/skeleton.svelte';
	import {
		MILESTONE_ORDER,
		RECORD_SHORT_LABELS,
		compactThreshold,
		formatPersonalRecordItem,
		formatRecordDay,
		type MilestoneType
	} from '$lib/utils/personalRecords';
	import type { ProfileRecords } from '$lib/utils/profileRecords';
	import { unitLabel } from '$lib/utils/weightUnits';
	import { SvelteSet } from 'svelte/reactivity';
	import ChevronDown from 'virtual:icons/lucide/chevron-down';
	import ChevronRight from 'virtual:icons/lucide/chevron-right';
	import Trophy from 'virtual:icons/lucide/trophy';

	let {
		status,
		records,
		refreshing = false,
		refreshFailed = false,
		onRetry
	}: {
		status: 'loading' | 'ready' | 'error';
		records: ProfileRecords | null;
		refreshing?: boolean;
		refreshFailed?: boolean;
		onRetry: () => void;
	} = $props();

	const collapsedGroups = new SvelteSet<string>();
	let allCollapsed = $derived(
		!!records && records.groups.length > 0 && records.groups.every((group) => collapsedGroups.has(group.key))
	);

	function toggleGroup(key: string) {
		if (collapsedGroups.has(key)) {
			collapsedGroups.delete(key);
		} else {
			collapsedGroups.add(key);
		}
	}

	function toggleAllGroups() {
		if (!records) return;
		if (allCollapsed) {
			collapsedGroups.clear();
			return;
		}
		for (const group of records.groups) collapsedGroups.add(group.key);
	}

	function milestoneLabel(counter: MilestoneType): string {
		switch (counter) {
			case 'workouts':
				return 'Workouts';
			case 'volume':
				return 'Volume';
			case 'reps':
				return 'Reps';
		}
	}

	function formatMilestoneValue(
		counter: MilestoneType,
		threshold: number,
		unit: ProfileRecords['homeWeightUnit']
	): string {
		switch (counter) {
			case 'workouts':
				return threshold.toLocaleString('en-US');
			case 'volume':
				return `${compactThreshold(threshold)} ${unitLabel(unit)}`;
			case 'reps':
				return compactThreshold(threshold);
		}
	}
</script>

{#if records === null && status === 'loading'}
	<div class="space-y-4" data-testid="profile-records-loading">
		<div class="space-y-2">
			<Skeleton class="h-4 w-24" />
			<Card.Root class="bg-background">
				<Card.Content class="space-y-2 p-3">
					<Skeleton class="h-5 w-full" />
					<Skeleton class="h-5 w-full" />
					<Skeleton class="h-5 w-full" />
				</Card.Content>
			</Card.Root>
		</div>
		<div class="space-y-2">
			<Skeleton class="h-4 w-36" />
			<Card.Root class="bg-background">
				<Card.Content class="space-y-3 p-3">
					<Skeleton class="h-5 w-40" />
					<Skeleton class="h-12 w-full" />
				</Card.Content>
			</Card.Root>
		</div>
	</div>
{:else if records === null && status === 'error'}
	<Card.Root class="bg-background" role="alert" data-testid="profile-records-error">
		<Card.Content class="space-y-2.5 p-4">
			<h3 class="text-sm font-semibold text-foreground">Couldn't load your records</h3>
			<p class="text-xs leading-relaxed text-muted-foreground">
				Check your connection and try again. Your account info and activity graph above still work.
			</p>
			<Button size="sm" onclick={onRetry}>Retry</Button>
		</Card.Content>
	</Card.Root>
{:else if records}
	<div class="space-y-4">
		{#if refreshFailed}
			<div
				class="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground"
				role="status"
				data-testid="profile-records-stale"
			>
				<span>Couldn't refresh records. Numbers shown may be out of date.</span>
				<Button variant="outline" size="sm" class="h-7 shrink-0 px-2.5 text-xs" disabled={refreshing} onclick={onRetry}>
					Retry
				</Button>
			</div>
		{/if}
		<!-- Milestones (latest earned per counter + next threshold, plain rows) -->
		<div class="space-y-1.5" data-testid="profile-milestones">
			<div class="flex items-center justify-between gap-2 px-0.5">
				<h3 class="text-sm font-semibold text-foreground">Milestones</h3>
				<span class="text-xs text-muted-foreground">Latest earned</span>
			</div>
			<div class="divide-y divide-border rounded-lg border bg-card px-3 py-2">
				{#each MILESTONE_ORDER as counter (counter)}
					{@const entry = records.shelf[counter]}
					{@const latest = entry.earned.at(-1) ?? null}
					<div
						class="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
						data-testid="profile-milestone-{counter}"
					>
						<div class="flex min-w-0 items-center gap-2">
							<RecordMedalIcon variant="star" earned={latest !== null} class="h-5 w-5 shrink-0" />
							<span class="text-xs text-muted-foreground">{milestoneLabel(counter)}</span>
							{#if latest !== null}
								<span class="text-xs font-semibold tabular-nums text-foreground">
									{formatMilestoneValue(counter, latest.threshold, records.homeWeightUnit)}
								</span>
							{:else}
								<span class="text-xs text-muted-foreground">None yet</span>
							{/if}
						</div>
						{#if entry.next !== null}
							<span class="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
								Next: {formatMilestoneValue(counter, entry.next, records.homeWeightUnit)}
							</span>
						{/if}
					</div>
				{/each}
			</div>
		</div>

		<!-- Personal records (grouped by muscle category, open by default) -->
		<div class="space-y-2.5" data-testid="profile-records-section">
			{#if records.groups.length === 0}
				<div class="flex items-center gap-2 px-0.5">
					<Trophy class="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
					<h3 class="text-sm font-semibold text-foreground">Personal records</h3>
				</div>
				<div
					class="rounded-lg border bg-card p-4 text-xs leading-relaxed text-muted-foreground"
					data-testid="profile-records-empty"
				>
					No personal records yet. Beat an earlier best on an exercise to earn your first medal.
				</div>
			{:else}
				<div class="space-y-0.5 px-0.5">
					<div class="flex items-center justify-between gap-2">
						<div class="flex min-w-0 items-center gap-2">
							<Trophy class="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
							<h3 class="text-sm font-semibold text-foreground">Personal records</h3>
						</div>
						<div class="flex shrink-0 items-center gap-2">
							<button
								type="button"
								class="text-xs font-medium text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
								data-testid="profile-records-toggle-all"
								onclick={toggleAllGroups}
							>
								{allCollapsed ? 'Expand all' : 'Collapse all'}
							</button>
							<span
								class="rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
								data-testid="profile-records-medal-count"
							>
								{records.trophy.medalCount}
								{records.trophy.medalCount === 1 ? 'medal' : 'medals'}
							</span>
						</div>
					</div>
					<p class="text-xs text-muted-foreground" data-testid="profile-records-summary">
						{records.trophy.exerciseCount}
						{records.trophy.exerciseCount === 1 ? 'exercise' : 'exercises'}{#if records.trophy.latestDayKey}
							{' · '}Latest medal <span class="whitespace-nowrap">{formatRecordDay(records.trophy.latestDayKey)}</span>
						{/if}
					</p>
				</div>

				<div class="space-y-2">
					{#each records.groups as group (group.key)}
						{@const isCollapsed = collapsedGroups.has(group.key)}
						<section
							class="overflow-hidden rounded-lg border bg-card"
							data-testid="profile-records-group"
							data-group={group.label}
						>
							<button
								type="button"
								aria-expanded={!isCollapsed}
								data-testid="profile-records-group-toggle"
								class="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/50 {isCollapsed
									? ''
									: 'border-b border-border'}"
								onclick={() => toggleGroup(group.key)}
							>
								<div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
									<span class="min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">
										{group.label}
									</span>
									<span class="text-xs text-muted-foreground">
										{group.exercises.length}
										{group.exercises.length === 1 ? 'exercise' : 'exercises'} · {group.medalCount}
										{group.medalCount === 1 ? 'medal' : 'medals'}
									</span>
								</div>
								<ChevronDown
									class="h-4 w-4 shrink-0 text-muted-foreground transition-transform {isCollapsed ? '-rotate-90' : ''}"
									aria-hidden="true"
								/>
							</button>

							{#if !isCollapsed}
								<div class="divide-y divide-border">
									{#each group.exercises as exercise (exercise.exerciseKey)}
										<a
											href="/stats?exercise={encodeURIComponent(exercise.name)}"
											data-testid="profile-record-exercise"
											class="flex items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/50"
										>
											<RecordMedalIcon class="mt-0.5 h-7 w-7 shrink-0" />
											<div class="min-w-0 flex-1 space-y-1">
												<div class="flex flex-wrap items-center gap-1.5">
													<span
														class="min-w-0 text-sm font-semibold leading-snug text-foreground [overflow-wrap:anywhere]"
													>
														{exercise.name}
													</span>
													{#if exercise.archived}
														<span
															class="rounded bg-secondary px-1.5 py-0.5 text-xs font-medium text-secondary-foreground"
															data-testid="profile-record-archived"
														>
															Archived
														</span>
													{/if}
												</div>
												<div class="space-y-1">
													{#each exercise.medals as medal (medal.type)}
														{@const formatted = formatPersonalRecordItem(
															medal.item,
															records.homeWeightUnit,
															exercise.distanceUnit,
															false
														)}
														<div
															class="flex items-baseline justify-between gap-2 text-xs leading-snug"
															data-testid="profile-record-medal"
														>
															<div class="min-w-0 [overflow-wrap:anywhere]">
																<span class="font-medium text-muted-foreground">
																	{RECORD_SHORT_LABELS[medal.type]}
																</span>
																<span class="ml-1 font-semibold tabular-nums text-foreground">
																	{formatted.valueText}
																</span>
															</div>
															<span class="shrink-0 whitespace-nowrap text-muted-foreground">
																{formatRecordDay(medal.dayKey)}
															</span>
														</div>
													{/each}
												</div>
											</div>
											<ChevronRight class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
										</a>
									{/each}
								</div>
							{/if}
						</section>
					{/each}
				</div>
			{/if}
		</div>
	</div>
{/if}
