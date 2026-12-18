<script lang="ts">
	let {
		variant = 'rank',
		earned = true,
		class: className = 'mt-0.5 h-7 w-7 shrink-0'
	}: {
		variant?: 'rank' | 'star';
		earned?: boolean;
		class?: string;
	} = $props();

	let ribbonLeft = $derived(earned ? '#2563eb' : '#9ca3af');
	let ribbonRight = $derived(earned ? '#3b82f6' : '#d1d5db');
	let outerCircle = $derived(earned ? '#f59e0b' : '#9ca3af');
	let innerCircle = $derived(earned ? '#fbbf24' : '#e5e7eb');
	let centerFill = $derived(earned ? '#78350f' : '#6b7280');
</script>

<svg class="{className}{earned ? '' : ' opacity-65'}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
	<path d="M8.5 3.5h4.2l1.8 6.5h-3.6L8.5 3.5Z" fill={ribbonLeft} />
	<path d="M19.5 3.5h-4.2l-1.8 6.5h3.6l2.4-6.5Z" fill={ribbonRight} />
	<circle cx="14" cy="17.5" r="7.5" fill={outerCircle} />
	<circle cx="14" cy="17.5" r="6" fill={innerCircle} />
	{#if variant === 'star'}
		<path
			d="M14 13.4l1.1 2.2 2.4.35-1.75 1.7.41 2.4L14 18.9l-2.16 1.15.41-2.4-1.75-1.7 2.4-.35L14 13.4Z"
			fill={centerFill}
		/>
	{:else}
		<text x="14" y="21.2" text-anchor="middle" font-size="10.5" font-weight="800" fill={centerFill}>1</text>
	{/if}
</svg>
