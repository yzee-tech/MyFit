<script lang="ts">
	import ResponsiveDialog from '$lib/components/ResponsiveDialog.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { formatWorkoutDate } from '$lib/utils/calendarDays';
	import { tooFarAhead } from '$lib/utils/futureTimes';
	import type { OutboxEntry } from '$lib/utils/outbox';
	import { formatWorkoutLength, workoutMinutes } from '$lib/utils/workoutLength';
	import { workoutOutbox } from '$lib/workoutOutbox.svelte';
	import { toast } from 'svelte-sonner';

	/**
	 * The workouts still waiting on this phone, at the top of the Workouts list: "Not sent yet" with Send now,
	 * or "Couldn't be sent" with the reason and Retry, Discard and Copy details (and, refused for a time too far
	 * ahead, Fix date and time: Retry would send the same time). Each shows its date, name, length and number
	 * of sets (not its volume: that is worked out on the server)
	 */
	let discarding: OutboxEntry | null = $state(null);
	let discardOpen = $state(false);
	// The text, when the phone wouldn't copy it: to select by hand
	let shownText: { clientId: string; text: string } | null = $state(null);

	const setCount = (entry: OutboxEntry) =>
		entry.request.workoutExercisesSets.reduce((total, sets) => total + sets.filter((set) => !set.skipped).length, 0);

	async function copy(entry: OutboxEntry) {
		const result = await workoutOutbox.copyDetails(entry.clientId);
		if (result.copied) {
			toast.success('Copied');
			shownText = null;
		} else {
			toast.error("Couldn't copy: the text is shown to select");
			shownText = { clientId: entry.clientId, text: result.text };
		}
	}

	// Fix date and time: the workout's local date, start time and length, prefilled with what it was stamped with
	const MAX_MINUTES = 600;
	let fixing: OutboxEntry | null = $state(null);
	let fixOpen = $state(false);
	let fixDate = $state('');
	let fixTime = $state('');
	let fixMinutes = $state(0);
	// What it was stamped with, to the millisecond: a field left as it was keeps its exact value
	type FixOriginal = { start: Date; end: Date; date: string; time: string };
	let fixOriginal = $state<FixOriginal | null>(null);
	let lengthEdited = $state(false);
	const pad = (value: number) => String(value).padStart(2, '0');
	let fixStart = $derived(
		fixOriginal && fixDate === fixOriginal.date && fixTime === fixOriginal.time
			? fixOriginal.start
			: new Date(`${fixDate}T${fixTime}`)
	);
	// On this phone's clock, which may be the wrong one: a hint, the server decides
	let fixStillAhead = $derived(tooFarAhead(fixStart));
	let fixTooLong = $derived(lengthEdited && Number(fixMinutes) > MAX_MINUTES);

	function askFix(entry: OutboxEntry) {
		const start = new Date(entry.request.workoutData.startedAt ?? entry.queuedAt);
		const end = new Date(entry.request.workoutData.endedAt ?? start);
		fixDate = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
		fixTime = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
		fixMinutes = workoutMinutes(start, end);
		fixOriginal = { start, end, date: fixDate, time: fixTime };
		lengthEdited = false;
		// As shown now: a tab that changes it meanwhile makes this dialog stale, and Save then changes nothing
		fixing = $state.snapshot(entry) as OutboxEntry;
		fixOpen = true;
	}

	async function saveFix() {
		if (!fixing || !fixOriginal) return;
		const start = fixStart;
		const minutes = Number(fixMinutes);
		if (Number.isNaN(start.getTime()) || (lengthEdited && (!Number.isFinite(minutes) || minutes < 0))) {
			toast.error('Enter a date, a start time and a length');
			return;
		}
		// Said in the dialog: never cut short without a word
		if (fixTooLong) return;
		// The length left as it was keeps its exact time, seconds included: the end moves with the start
		const end = lengthEdited
			? new Date(start.getTime() + Math.round(minutes) * 60000)
			: new Date(fixOriginal.end.getTime() + (start.getTime() - fixOriginal.start.getTime()));
		const opened = fixing;
		fixOpen = false;
		fixing = null;
		const result = await workoutOutbox.fixTimes(opened, start, end);
		if (result === 'sent') {
			toast.success('Workout sent');
		} else if (result === 'queued') {
			toast.info('Saved on this phone. Not sent yet.');
		} else if (result === 'unconfirmed') {
			toast.error(
				"Couldn't confirm this workout was sent, and it's no longer waiting on this phone (discarded in another tab, or signed out). Check your Workouts list."
			);
		} else if (result === 'gone') {
			toast.error(
				'This workout is no longer waiting on this phone (sent or discarded, maybe in another tab). Nothing was changed.'
			);
		} else if (result === 'changed') {
			toast.error('This workout was changed in another tab. Nothing was saved: have a look and try again.');
		} else if (result === 'storage') {
			toast.error("Couldn't change it on this phone");
		}
	}

	function askDiscard(entry: OutboxEntry) {
		discarding = entry;
		discardOpen = true;
	}

	function discard() {
		if (discarding) workoutOutbox.discard(discarding.clientId);
		discarding = null;
		discardOpen = false;
		toast.success('Workout discarded');
	}
</script>

{#each workoutOutbox.entries as entry (entry.clientId)}
	{@const refused = entry.state === 'refused'}
	<div
		class="flex flex-col gap-0.5 rounded-md border bg-card p-2 {refused ? 'border-destructive' : 'border-primary'}"
		data-state={entry.state}
		data-testid="outbox-card"
	>
		<span class="flex items-baseline justify-between gap-2">
			<span class="whitespace-nowrap text-lg font-semibold">
				{formatWorkoutDate(entry.request.workoutData.startedAt ?? entry.queuedAt)}
			</span>
			<span class="flex min-w-0 items-center gap-1 text-muted-foreground">
				<span
					class="shrink-0 whitespace-nowrap rounded-full border px-1.5 text-xs {refused
						? 'border-destructive text-destructive'
						: 'border-primary text-primary'}"
					data-testid="outbox-card-tag"
				>
					{refused ? "Couldn't be sent" : entry.state === 'signIn' ? 'Sign in to send' : 'Not sent yet'}
				</span>
				<span class="truncate" data-testid="outbox-card-name">{entry.label}</span>
			</span>
		</span>
		<span class="flex gap-4 text-sm text-muted-foreground">
			<span>
				{formatWorkoutLength(
					entry.request.workoutData.startedAt ?? entry.queuedAt,
					entry.request.workoutData.endedAt ?? entry.queuedAt
				)}
			</span>
			<span data-testid="outbox-card-sets">
				<span class="font-medium text-foreground">{setCount(entry)}</span>
				{setCount(entry) === 1 ? 'set' : 'sets'}
			</span>
		</span>
		{#if refused && entry.lastError}
			<span class="text-sm" data-testid="outbox-card-reason">{entry.lastError}</span>
		{/if}
		<div class="mt-1 flex flex-wrap gap-2">
			{#if refused}
				<Button
					class="h-8"
					disabled={workoutOutbox.sending}
					onclick={() => workoutOutbox.retry(entry.clientId)}
					size="sm"
					variant="outline"
				>
					Retry
				</Button>
				<Button
					class="h-8 text-destructive hover:text-destructive"
					onclick={() => askDiscard(entry)}
					size="sm"
					variant="outline"
				>
					Discard
				</Button>
				<Button class="h-8" onclick={() => copy(entry)} size="sm" variant="outline">Copy details</Button>
				{#if entry.fixTimes}
					<Button class="h-8" disabled={workoutOutbox.sending} onclick={() => askFix(entry)} size="sm">
						Fix date and time
					</Button>
				{/if}
			{:else}
				<Button class="h-8" disabled={workoutOutbox.sending} onclick={() => workoutOutbox.send('manual')} size="sm">
					Send now
				</Button>
			{/if}
		</div>
		{#if shownText?.clientId === entry.clientId}
			<textarea
				class="mt-1 h-40 w-full rounded-md border bg-background p-2 font-mono text-xs"
				data-testid="outbox-card-text"
				readonly
				value={shownText.text}
			></textarea>
		{/if}
	</div>
{/each}

<ResponsiveDialog cancelLabel="Cancel" title="Discard this workout?" bind:open={discardOpen}>
	{#snippet description()}
		{#if discarding}
			{formatWorkoutDate(discarding.request.workoutData.startedAt ?? discarding.queuedAt)}, {discarding.label}
			({formatWorkoutLength(
				discarding.request.workoutData.startedAt ?? discarding.queuedAt,
				discarding.request.workoutData.endedAt ?? discarding.queuedAt
			)}) was never saved to your account. Discarding deletes it from this phone for good.
		{/if}
	{/snippet}
	<Button data-testid="outbox-discard-confirm" onclick={discard} variant="destructive">Discard</Button>
</ResponsiveDialog>

<ResponsiveDialog cancelLabel="Cancel" title="Fix date and time" bind:open={fixOpen}>
	{#snippet description()}
		{#if fixing}
			{fixing.label}: when it really started, and how long it took. It is then sent again.
		{/if}
	{/snippet}
	<div class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
		<Label for="outbox-fix-date">Date</Label>
		<Input id="outbox-fix-date" required type="date" bind:value={fixDate} />
		<Label for="outbox-fix-time">Start time</Label>
		<Input id="outbox-fix-time" required type="time" bind:value={fixTime} />
		<Label for="outbox-fix-minutes">Length (min)</Label>
		<Input
			id="outbox-fix-minutes"
			max={MAX_MINUTES}
			min={0}
			oninput={() => (lengthEdited = true)}
			step={1}
			type="number"
			bind:value={fixMinutes}
		/>
	</div>
	{#if fixTooLong}
		<p class="text-sm text-destructive" data-testid="outbox-fix-too-long">
			A workout can be at most {MAX_MINUTES} minutes (10 hours) long.
		</p>
	{/if}
	{#if fixStillAhead}
		<p class="text-sm text-destructive" data-testid="outbox-fix-ahead">
			The start time is more than an hour from now. Pick a time that has already passed.
		</p>
	{/if}
	<Button onclick={saveFix}>Save and send</Button>
</ResponsiveDialog>
