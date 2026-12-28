<script lang="ts">
	let { variant }: { variant: string } = $props();
</script>

{#if variant === 'a'}
	<span>Payee</span>{#if true} <span>· note</span>{/if}
{:else if variant === 'b'}
	<span>Payee</span>{#if true}<span>{' · '}note</span>{/if}
{:else if variant === 'c'}
	<span>Payee</span>{#if true}
		<span>· note</span>
	{/if}
{:else if variant === 'd'}
	<span>Payee</span>{#if true}<span> · note</span>{/if}
{:else if variant === 'e'}
	<span>Payee</span> {#if true}<span>· note</span>{/if}
{/if}
