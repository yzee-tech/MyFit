<script lang="ts">
	import { onMount } from 'svelte';
	import ChevronLeft from 'virtual:icons/lucide/chevron-left';
	import ChevronRight from 'virtual:icons/lucide/chevron-right';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { activityGraphWeeks } from '$lib/utils/activityGraphWindow';
	import { localDayKey } from '$lib/utils/calendarDays';

	interface WorkoutData {
		startedAt: Date;
	}

	let { workouts = [] }: { workouts: WorkoutData[] } = $props();

	// A week column is 12 px wide with a 2 px gap
	const COLUMN_WIDTH = 14;

	// Days are local days everywhere here (a workout late in the evening is that evening's, whatever UTC says)
	const now = new Date();
	const today = { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };

	// Calendar structure: 53 weeks × 7 days, today in the last column (the days are worked out as numbers in
	// activityGraphWindow.ts, and only become a local Date here, for the cell's key and label)
	const gridWeeks = activityGraphWeeks(today).map((week) =>
		week.map(({ year, month, day }) => {
			const date = new Date(year, month - 1, day);
			return { date, dayKey: localDayKey(date) };
		})
	);

	// Create a reactive map of local days to workout counts so updates (e.g. a queued workout sent while
	// Profile is open) refresh the grid and popovers without a full reload
	let workoutsByDate = $derived.by(() => {
		const map = new Map<string, number>();
		for (const workout of workouts) {
			const dateKey = localDayKey(new Date(workout.startedAt));
			map.set(dateKey, (map.get(dateKey) ?? 0) + 1);
		}
		return map;
	});

	let weeks = $derived(
		gridWeeks.map((week) => week.map(({ date, dayKey }) => ({ date, count: workoutsByDate.get(dayKey) ?? 0 })))
	);

	function getColor(count: number): string {
		// Strong enough to see on the card in both themes (muted at 30% was close to invisible in dark mode)
		if (count === 0) return 'bg-muted-foreground/20';
		if (count === 1) return 'bg-green-500/30 dark:bg-green-400/30';
		if (count === 2) return 'bg-green-500/60 dark:bg-green-400/60';
		return 'bg-green-500 dark:bg-green-400';
	}

	function formatDate(date: Date): string {
		return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
	}

	function getPopoverText(count: number, date: Date): string {
		if (count === 0) return `No workouts on ${formatDate(date)}`;
		return `${count} workout${count > 1 ? 's' : ''} on ${formatDate(date)}`;
	}

	const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	const monthLabels: { month: string; weekIndex: number }[] = [];

	let currentMonth = -1;
	gridWeeks.forEach((week, index) => {
		const firstDay = week[0];
		const month = firstDay.date.getMonth();
		if (month !== currentMonth && firstDay.date.getDate() <= 7) {
			monthLabels.push({ month: months[month], weekIndex: index });
			currentMonth = month;
		}
	});

	// The graph opens on the newest weeks (on a phone only about 20 weeks fit), and the older ones are a swipe,
	// a scroll or a tap on a button away. It stays hidden until it has been moved there, so the old end never flashes
	let scroller: HTMLDivElement | undefined = $state();
	let ready = $state(false);
	let atStart = $state(true);
	let atEnd = $state(true);

	function updateEnds() {
		if (!scroller) return;
		atStart = scroller.scrollLeft <= 1;
		// A pixel or two short counts as the end: scroll positions and sizes are rounded
		atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2;
	}

	// True while the graph is on the newest end, so that a change of width keeps it there
	let onNewestEnd = true;

	function onScroll() {
		updateEnds();
		onNewestEnd = atEnd;
	}

	onMount(() => {
		if (scroller) scroller.scrollLeft = scroller.scrollWidth;
		updateEnds();
		ready = true;

		// Turning the phone, or resizing the window, changes how many weeks fit without any scroll event: the
		// buttons and fades would show the old state, and a graph on the newest end would be left with the
		// newest weeks cut off. Widening is also covered: the browser moves the graph back by itself
		const observer = new ResizeObserver(() => {
			if (scroller && onNewestEnd) scroller.scrollLeft = scroller.scrollWidth;
			updateEnds();
		});
		if (scroller) observer.observe(scroller);
		return () => observer.disconnect();
	});

	/** About one screen of weeks, with a few weeks of overlap so the eye keeps its place */
	function scrollWeeks(direction: -1 | 1) {
		// aria-disabled buttons stay focusable (a disabled one that has focus loses it), so a press must do nothing here
		if (!scroller || (direction < 0 && atStart) || (direction > 0 && atEnd)) return;
		const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const step = Math.max(COLUMN_WIDTH, scroller.clientWidth - 3 * COLUMN_WIDTH);
		scroller.scrollBy({ left: direction * step, behavior: reduceMotion ? 'auto' : 'smooth' });
	}
</script>

<div class="space-y-2">
	<div class="py-2 text-sm font-semibold">Workout graph</div>
	<div class="flex gap-1">
		<!-- Day labels: a set width, outside the scrolling part so they stay in view -->
		<div class="w-7 shrink-0 text-[10px] text-muted-foreground">
			<!-- The height of the month labels' row -->
			<div class="mb-1 h-4"></div>
			<div class="grid grid-rows-7 items-center gap-[2px]">
				<div class="h-3">Sun</div>
				<div class="h-3">Mon</div>
				<div class="h-3">Tue</div>
				<div class="h-3">Wed</div>
				<div class="h-3">Thu</div>
				<div class="h-3">Fri</div>
				<div class="h-3">Sat</div>
			</div>
		</div>

		<div class="relative min-w-0 flex-1">
			<!-- A scrolling area has to be reachable with the keyboard, so it takes focus -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				bind:this={scroller}
				class="overflow-x-auto overscroll-x-contain pb-2"
				class:invisible={!ready}
				role="region"
				aria-label="Workout graph, scrolls sideways"
				tabindex="0"
				onscroll={onScroll}
			>
				<!-- The right padding holds the last month label, which hangs past the last column: without it the
					scrollable width follows that text's width, and a font loading after the graph has opened
					on the newest end would leave it a few pixels short of it -->
				<div class="w-max pr-6">
					<!-- Month labels -->
					<div class="relative mb-1 h-4">
						{#each monthLabels as { month, weekIndex }}
							<span class="absolute text-xs text-muted-foreground" style="left: {weekIndex * COLUMN_WIDTH}px;">
								{month}
							</span>
						{/each}
					</div>

					<!-- Weeks grid -->
					<div class="flex gap-[2px]">
						{#each weeks as week}
							<div class="grid grid-rows-7 gap-[2px]">
								{#each week as day}
									<Popover.Root>
										<Popover.Trigger
											class="h-3 w-3 rounded-sm transition-all hover:ring-2 hover:ring-offset-1 {getColor(day.count)}"
											aria-label={day.date.toLocaleDateString()}
										/>
										<Popover.Content class="w-auto p-2 text-sm">
											<p>{getPopoverText(day.count, day.date)}</p>
										</Popover.Content>
									</Popover.Root>
								{/each}
							</div>
						{/each}
					</div>
				</div>
			</div>

			<!-- Fades at the edges that say there is more; they never take a tap from a cell -->
			{#if !atStart}
				<div
					class="pointer-events-none absolute left-0 top-5 flex h-24 w-6 items-center bg-gradient-to-r from-background to-transparent"
					aria-hidden="true"
				>
					<ChevronLeft class="h-4 w-4 text-muted-foreground" />
				</div>
			{/if}
			{#if !atEnd}
				<div
					class="pointer-events-none absolute right-0 top-5 flex h-24 w-6 items-center justify-end bg-gradient-to-l from-background to-transparent"
					aria-hidden="true"
				>
					<ChevronRight class="h-4 w-4 text-muted-foreground" />
				</div>
			{/if}
		</div>
	</div>

	<div class="flex justify-between gap-2">
		<Button
			variant="outline"
			size="sm"
			aria-disabled={atStart}
			class="aria-disabled:pointer-events-none aria-disabled:opacity-50"
			onclick={() => scrollWeeks(-1)}
		>
			<ChevronLeft class="mr-1 h-4 w-4" aria-hidden="true" />
			Earlier weeks
		</Button>
		<Button
			variant="outline"
			size="sm"
			aria-disabled={atEnd}
			class="aria-disabled:pointer-events-none aria-disabled:opacity-50"
			onclick={() => scrollWeeks(1)}
		>
			Later weeks
			<ChevronRight class="ml-1 h-4 w-4" aria-hidden="true" />
		</Button>
	</div>
</div>
