<script lang="ts">
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import * as Drawer from '$lib/components/ui/drawer/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { onMount, type Snippet } from 'svelte';

	type PropsType = {
		title: string;
		description?: Snippet;
		open: boolean;
		/** When false, blocks outside click, Escape, and mobile swipe-down on both desktop and phone;
		 * deliberate buttons (Cancel/Discard and desktop X) still close the dialog */
		dismissible?: boolean;
		triggerButtonVariant?: Button['$$prop_def']['variant'];
		triggerButtonSize?: Button['$$prop_def']['size'];
		triggerButtonAriaLabel?: string;
		triggerButtonContent?: Snippet;
		cancelButtonVariant?: Button['$$prop_def']['variant'];
		/** A close button with this label on desktop too (the phone drawer always has one, "Cancel") */
		cancelLabel?: string;
		children?: Snippet;
		/** Content that can be taller than the screen (e.g. the exercise form): it scrolls inside, so its buttons
		 * stay reachable */
		long?: boolean;
	};

	let {
		title,
		description,
		open = $bindable(false),
		dismissible = true,
		triggerButtonVariant = 'outline',
		triggerButtonSize = 'default',
		triggerButtonAriaLabel = '',
		triggerButtonContent,
		cancelButtonVariant = 'outline',
		cancelLabel,
		children,
		long = false
	}: PropsType = $props();

	let isDesktop = $state(false);
	onMount(() => (isDesktop = window.matchMedia('(min-width: 768px)').matches));

	/** vaul-svelte's Escape handler ignores `dismissible`; stop Escape at the drawer before it reaches document */
	function blockEscape(node: HTMLElement, locked: boolean) {
		let isLocked = locked;
		const drawer = node.closest<HTMLElement>('[data-vaul-drawer]');
		function onKeydown(event: KeyboardEvent) {
			if (isLocked && event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
			}
		}
		drawer?.addEventListener('keydown', onKeydown);
		return {
			update(next: boolean) {
				isLocked = next;
			},
			destroy() {
				drawer?.removeEventListener('keydown', onKeydown);
			}
		};
	}
</script>

{#if isDesktop}
	<Dialog.Root closeOnEscape={dismissible} closeOnOutsideClick={dismissible} bind:open>
		{#if triggerButtonContent}
			<Dialog.Trigger asChild let:builder>
				<Button
					aria-label={triggerButtonAriaLabel}
					builders={[builder]}
					size={triggerButtonSize}
					variant={triggerButtonVariant}
				>
					{@render triggerButtonContent()}
				</Button>
			</Dialog.Trigger>
		{/if}
		<Dialog.Content class="sm:max-w-[425px] {long ? 'flex max-h-[90dvh] flex-col' : ''}">
			<Dialog.Header>
				<Dialog.Title>{title}</Dialog.Title>
				{#if description}
					<Dialog.Description>
						{@render description()}
					</Dialog.Description>
				{/if}
			</Dialog.Header>
			{#if long}
				<div class="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto px-1">
					{#if children}
						{@render children()}
					{/if}
				</div>
			{:else if children}
				{@render children()}
			{/if}
			{#if cancelLabel}
				<Button onclick={() => (open = false)} variant={cancelButtonVariant}>{cancelLabel}</Button>
			{/if}
		</Dialog.Content>
	</Dialog.Root>
{:else}
	<Drawer.Root {dismissible} bind:open>
		{#if triggerButtonContent}
			<Drawer.Trigger asChild let:builder>
				<Button
					aria-label={triggerButtonAriaLabel}
					builders={[builder]}
					size={triggerButtonSize}
					variant={triggerButtonVariant}
				>
					{@render triggerButtonContent()}
				</Button>
			</Drawer.Trigger>
		{/if}
		<Drawer.Content class="h-fit {long ? 'max-h-[92dvh]' : ''}">
			<Drawer.Header>
				<Drawer.Title>{title}</Drawer.Title>
				{#if description}
					<Drawer.Description>
						{@render description()}
					</Drawer.Description>
				{/if}
			</Drawer.Header>
			<div class="flex flex-col gap-2 px-4 {long ? 'min-h-0 overflow-y-auto' : ''}" use:blockEscape={!dismissible}>
				{#if children}
					{@render children()}
				{/if}
			</div>
			<Drawer.Footer class="my-0 shrink pt-2">
				<Drawer.Close asChild let:builder>
					<Button builders={[builder]} variant={cancelButtonVariant}>{cancelLabel ?? 'Cancel'}</Button>
				</Drawer.Close>
			</Drawer.Footer>
		</Drawer.Content>
	</Drawer.Root>
{/if}
