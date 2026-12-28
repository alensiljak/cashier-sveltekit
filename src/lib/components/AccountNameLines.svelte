<script lang="ts">
	import { Account } from '#lib/data/model';

	interface Props {
		/** Full account name, e.g. "Assets:Bank:Checking". */
		name: string;
		/** Hide the parent line and show only the main account name. */
		compact?: boolean;
		/** Extra classes for the main account name, e.g. colour or underline. */
		leafClass?: string;
	}
	let { name, compact = false, leafClass = '' }: Props = $props();

	const account = $derived(new Account(name));
	const namespace = $derived(account.getParentName());
	const leafName = $derived(account.getAccountName());
	const showParent = $derived(namespace !== '' && !compact);
</script>

<!-- Two-line account name, shared by AccountRow (Account Groups, Favourites) and
     XactDetailHero (Transaction Actions): the parent account (first two segments)
     small and muted above, the main account (the remaining segments) below. -->
{#if showParent}
	<small class="text-base-content/50 block truncate leading-tight">{namespace}</small>
{/if}
<span class="block truncate {showParent ? 'ml-2' : ''} {leafClass}">{leafName}</span>
