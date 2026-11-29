<script lang="ts">
	import { trpc } from '$lib/trpc/client';
	import { sundayWeek, sundayWeekDay } from '$lib/utils/stats';
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import { readWeekChecks, saveWeekChecks } from '../weekChecks';
	import { getStorage } from '$lib/utils/safeStorage';
	import H3 from '$lib/components/ui/typography/H3.svelte';
	import { SECTION_HEADING } from '../sectionHeading';
	import CheckIcon from 'virtual:icons/lucide/check';

	const letters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
	const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

	// This week on the phone's calendar, worked out once the page is on the phone: the server's clock
	// and time zone aren't the phone's, so the page drawn on the server shows the strip without days. A
	// page left open past Saturday shows last week until it's opened again
	let week: ReturnType<typeof sundayWeek> | null = $state(null);
	let today = $state(0);
	// Days (0 = Sunday) with a workout; none until they've loaded, or if they can't be
	let doneDays: Set<number> = $state(new Set());

	onMount(async () => {
		const now = new Date();
		const thisWeek = sundayWeek(now);
		week = thisWeek;
		today = now.getDay();
		// The saved checks (this account's, this week's only) show at once, then the server is asked as early as
		// the strip mounts. Not earlier (module scope): this script also runs on the server, where trpc() throws
		// without a load event, so every server-drawn dashboard would fail
		const session = $page.data.session as { user?: { id?: string }; userId?: string } | null | undefined;
		const userId = session?.user?.id ?? session?.userId;
		// Even reading the localStorage property can throw (storage blocked): without the checks then, but the
		// server must still be asked
		const storage = getStorage();
		if (userId && storage) {
			const saved = readWeekChecks(storage, userId, thisWeek.from);
			if (saved) doneDays = saved;
		}
		try {
			const times = await trpc().stats.weekWorkoutTimes.query({ from: thisWeek.from, to: thisWeek.to });
			const days = new Set(
				times.map((at) => sundayWeekDay(new Date(at), thisWeek)).filter((day): day is number => day !== null)
			);
			doneDays = days;
			if (userId && storage) saveWeekChecks(storage, userId, thisWeek.from, days);
		} catch {
			// Just the week, with the saved checks if there were any
		}
	});
</script>

<div class="mb-6" data-testid="week-strip">
	<H3 class={SECTION_HEADING}>This week</H3>
	<div class="rounded-lg border bg-card px-2 py-2">
		{#if week}
			<div class="grid grid-cols-7">
				{#each week.days as day, idx}
					<!-- A check never shows on a day after today (saved or wrongly dated): the dimmed date shows instead -->
					{@const done = doneDays.has(idx) && idx <= today}
					{@const isToday = idx === today}
					<div
						class="flex flex-col items-center gap-0.5"
						aria-label="{names[idx]} {day.getDate()}{done ? ', workout done' : ''}{isToday ? ', today' : ''}"
						data-done={done}
						data-testid="week-day-{idx}"
						data-today={isToday}
						role="img"
					>
						<span class="text-[11px] {isToday ? 'font-bold text-foreground' : 'font-medium text-muted-foreground'}">
							{letters[idx]}
						</span>
						{#if done}
							<span class="flex h-7 w-7 items-center justify-center rounded-full bg-green-600 text-white">
								<CheckIcon class="h-4 w-4" />
							</span>
						{:else}
							<span
								class="flex h-7 w-7 items-center justify-center rounded-full text-xs text-muted-foreground {isToday
									? 'border-2 border-primary'
									: 'border'} {idx > today ? 'opacity-50' : ''}"
							>
								{day.getDate()}
							</span>
						{/if}
					</div>
				{/each}
			</div>
		{:else}
			<!-- Same height as the days, so nothing moves when they appear -->
			<div class="h-12"></div>
		{/if}
	</div>
</div>
