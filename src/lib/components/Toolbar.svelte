<script lang="ts">
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import Menu from '@lucide/svelte/icons/menu';
	import type { Snippet } from 'svelte';
	import { desktopNavVisible, drawerState } from '#lib/data/mainStore';
	import NotificationBell from './NotificationBell.svelte';

	// Props
	type Props = {
		title?: string;
		/** Left of the bell: a status that comes and goes takes width from the title, not the icons. */
		status?: Snippet;
		actions?: Snippet;
		menuItems?: Snippet;
	};
	let { title = 'Cashier', status, actions, menuItems }: Props = $props();

	let dropdownBtn: HTMLButtonElement = $state()!;

	// methods

	function toggleSidebar() {
		// Hamburger always opens/closes the temporary overlay drawer; it never
		// reflows the layout. Only the pin button in the nav itself (see
		// navigation.svelte) toggles the permanent, reflowing sidebar.
		drawerState.update((state) => !state);
	}
</script>

<!-- Toolbar for pages -->
<div class="relative sticky top-0 z-10">
	<div class="navbar bg-primary text-base-content h-14 min-h-14 py-1 shadow-sm">
		<div class="flex-none">
			<button
				class="btn btn-square btn-ghost hover-transparent h-12 w-12 rounded border-0 {$desktopNavVisible
					? 'lg:hidden'
					: ''}"
				onclick={toggleSidebar}
			>
				<span>
					<Menu size={22} />
				</span>
			</button>
		</div>
		<div class="flex-1">
			<p class="w-full pl-0 text-xl leading-7 font-bold">{title}</p>
		</div>
		{#if status}
			<div class="flex-none">
				{@render status()}
			</div>
		{/if}
		<div class="flex-none">
			<NotificationBell />
		</div>
		{#if actions}
			<div class="flex-none">
				{@render actions()}
			</div>
		{/if}
		{#if menuItems}
			<div class="flex-none">
				<div class="dropdown dropdown-end">
					<button
						bind:this={dropdownBtn}
						tabindex="0"
						class="btn btn-ghost btn-circle hover-transparent h-12 w-12"
					>
						<EllipsisVertical size={22} />
					</button>
					<ul
						role="menu"
						class="menu dropdown-content bg-primary rounded-box z-1 mt-1 w-52 p-2 shadow"
						onclick={() => {
							dropdownBtn.blur();
							if (document.activeElement instanceof HTMLElement) {
								document.activeElement.blur();
							}
						}}
						onkeydown={(e) => e.key === 'Escape' && dropdownBtn.blur()}
					>
						{@render menuItems?.()}
					</ul>
				</div>
			</div>
		{/if}
	</div>
	<div class="gloss-effect absolute inset-0"></div>
</div>

<style>
	.btn.btn-ghost.hover-transparent:hover {
		background-color: rgba(255, 255, 255, 0.15); /* Light transparent overlay for primary text */
	}

	.gloss-effect {
		background: linear-gradient(to bottom, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0));
		pointer-events: none; /* Allows interaction with underlying elements */
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		background-size: 200px; /* Adjust size for shimmer effect */
		animation: shimmer 2s infinite linear; /* Optional shimmering effect */
	}

	@keyframes shimmer {
		from {
			background-position: -200px;
		}
		to {
			background-position: 200px;
		}
	}
</style>
