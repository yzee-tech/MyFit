<script lang="ts">
	import { page } from '$app/stores';
	import H3 from '$lib/components/ui/typography/H3.svelte';
	import { trpcSolo } from '$lib/trpc/client';
	import {
		formatMilestoneSummary,
		formatPersonalRecordItem,
		formatPrevDate,
		formatRecordDay,
		personalRecordsDays,
		personalRecordsWindow,
		type PersonalRecordsResult
	} from '$lib/utils/personalRecords';
	import { workoutOutbox } from '$lib/workoutOutbox.svelte';
	import { onMount } from 'svelte';
	import ChevronRight from 'virtual:icons/lucide/chevron-right';
	import Trophy from 'virtual:icons/lucide/trophy';
	import { readPersonalRecordsCache, savePersonalRecordsCache } from '../personalRecordsCache';
	import { SECTION_HEADING } from '../sectionHeading';

	const COLLAPSED_LIMIT = 3;

	let result = $state<PersonalRecordsResult | null>(null);
	let expanded = $state(false);
	let mounted = $state(false);
	let lastSyncedCount = 0;
	let latestRefresh = 0;

	let homeUnit = $derived($page.data.homeWeightUnit ?? 'KG');
	let visibleRows = $derived(result ? (expanded ? result.rows : result.rows.slice(0, COLLAPSED_LIMIT)) : []);
	let canToggle = $derived((result?.rows.length ?? 0) > COLLAPSED_LIMIT);

	async function refreshFromServer(userId: string | undefined) {
		const mine = ++latestRefresh;
		const now = new Date();
		const window = personalRecordsWindow(now);
		try {
			const fresh = await trpcSolo().stats.personalRecords.query({
				from: window.from,
				to: window.to,
				utcOffsetMinutes: now.getTimezoneOffset(),
				days: personalRecordsDays(now)
			});
			if (mine !== latestRefresh) return; // a newer refresh started, ignore this older answer
			result = fresh;
			if (userId) savePersonalRecordsCache(localStorage, userId, fresh, homeUnit);
		} catch {
			// Keep any validated cached rows on screen when offline or unreachable
		}
	}

	onMount(() => {
		const now = new Date();
		const window = personalRecordsWindow(now);
		const session = $page.data.session as { user?: { id?: string }; userId?: string } | null | undefined;
		const userId = session?.user?.id ?? session?.userId;
		lastSyncedCount = workoutOutbox.sentCount;
		mounted = true;

		if (userId) {
			const cached = readPersonalRecordsCache(localStorage, userId, window.from, window.to, homeUnit);
			if (cached) result = cached;
		}

		void refreshFromServer(userId);
	});

	$effect(() => {
		const count = workoutOutbox.sentCount;
		if (!mounted || count === lastSyncedCount) return;
		lastSyncedCount = count;
		const session = $page.data.session as { user?: { id?: string }; userId?: string } | null | undefined;
		const userId = session?.user?.id ?? session?.userId;
		void refreshFromServer(userId);
	});
</script>

{#snippet goldMedal()}
	<svg class="mt-0.5 h-7 w-7 shrink-0" viewBox="0 0 28 28" fill="none" aria-hidden="true">
		<path d="M8.5 3.5h4.2l1.8 6.5h-3.6L8.5 3.5Z" fill="#2563eb" />
		<path d="M19.5 3.5h-4.2l-1.8 6.5h3.6l2.4-6.5Z" fill="#3b82f6" />
		<circle cx="14" cy="17.5" r="7.5" fill="#f59e0b" />
		<circle cx="14" cy="17.5" r="6" fill="#fbbf24" />
		<text x="14" y="21.2" text-anchor="middle" font-size="10.5" font-weight="800" fill="#78350f">1</text>
	</svg>
{/snippet}

{#if result && result.rows.length > 0}
	<div class="mb-6" data-testid="personal-records-section">
		<div class="mb-3 flex items-center justify-between gap-2">
			<H3 class="{SECTION_HEADING} mb-0 flex items-center gap-2">
				<Trophy class="h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
				<span>Personal records · past 7 days</span>
			</H3>
			<span
				class="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
				data-testid="personal-records-count"
			>
				{result.totalRecords}
			</span>
		</div>

		<div class="overflow-hidden rounded-lg border bg-card">
			<div class="divide-y divide-border" data-testid="personal-records-rows">
				{#each visibleRows as row}
					{#if row.kind === 'exercise'}
						<a
							href="/stats?exercise={encodeURIComponent(row.exerciseName)}"
							class="flex items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/50"
							data-testid="personal-record-row"
						>
							{@render goldMedal()}
							<div class="min-w-0 flex-1">
								<div class="min-w-0 break-words text-sm font-semibold leading-snug text-foreground">
									{row.headline}
								</div>
								<div class="mt-0.5 break-words text-xs leading-snug text-muted-foreground">
									<span class="font-medium text-foreground">{row.exerciseName}</span> ·
									<span class="whitespace-nowrap">{formatRecordDay(row.dayKey)}</span>
								</div>
								<div class="mt-1.5 space-y-1">
									{#each row.items as item}
										{@const formatted = formatPersonalRecordItem(
											item,
											homeUnit,
											row.distanceUnit,
											row.items.length > 1
										)}
										<div class="flex items-start justify-between gap-2 text-xs leading-snug">
											<div class="min-w-0 break-words text-muted-foreground">
												<span class="font-medium text-foreground">{formatted.valueText}</span> · prev best
												{formatted.prevText}
												<span class="whitespace-nowrap">({formatPrevDate(item.prevAt)})</span>
											</div>
											<span
												class="shrink-0 whitespace-nowrap rounded-full bg-green-500/15 px-2 py-0.5 text-xs font-semibold text-green-700 dark:text-green-400"
												data-testid="personal-record-delta"
											>
												{formatted.deltaText}
											</span>
										</div>
									{/each}
								</div>
							</div>
							<ChevronRight class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
						</a>
					{:else}
						<a
							href="/workouts/{encodeURIComponent(row.workoutId)}"
							class="flex items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/50"
							data-testid="personal-record-row"
						>
							{@render goldMedal()}
							<div class="min-w-0 flex-1">
								<div class="min-w-0 break-words text-sm font-semibold leading-snug text-foreground">
									{row.headline}
								</div>
								<div class="mt-0.5 break-words text-xs leading-snug text-muted-foreground">
									<span class="font-medium text-foreground">{formatMilestoneSummary(row, homeUnit)}</span> ·
									<span class="whitespace-nowrap">{formatRecordDay(row.dayKey)}</span>
								</div>
							</div>
							<ChevronRight class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
						</a>
					{/if}
				{/each}
			</div>

			{#if canToggle}
				<button
					type="button"
					class="w-full border-t border-border py-2.5 text-xs font-medium text-primary transition-colors hover:bg-muted/50"
					data-testid="personal-records-toggle"
					onclick={() => (expanded = !expanded)}
				>
					{expanded ? 'Show less' : `Show all ${result.totalRecords} records`}
				</button>
			{/if}
		</div>
	</div>
{/if}
