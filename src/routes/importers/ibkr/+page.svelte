<script lang="ts">
	import ImporterConfigPage from '#lib/importers/ImporterConfigPage.svelte';
	import IbkrConfigForm from '#lib/importers/ibkr/IbkrConfigForm.svelte';
</script>

<ImporterConfigPage
	importerId="ibkr"
	title="Interactive Brokers"
	formComponent={IbkrConfigForm}
/>
