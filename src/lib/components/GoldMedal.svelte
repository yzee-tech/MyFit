<script lang="ts">
	let { class: className = 'mt-0.5 h-7 w-7 shrink-0' }: { class?: string } = $props();
</script>

<!-- The personal-records medal (the dashboard card and the Profile): decorative, the text beside it says what it is -->
<svg class={className} viewBox="0 0 28 28" fill="none" aria-hidden="true">
	<path d="M8.5 3.5h4.2l1.8 6.5h-3.6L8.5 3.5Z" fill="#2563eb" />
	<path d="M19.5 3.5h-4.2l-1.8 6.5h3.6l2.4-6.5Z" fill="#3b82f6" />
	<circle cx="14" cy="17.5" r="7.5" fill="#f59e0b" />
	<circle cx="14" cy="17.5" r="6" fill="#fbbf24" />
	<text x="14" y="21.2" text-anchor="middle" font-size="10.5" font-weight="800" fill="#78350f">1</text>
</svg>
