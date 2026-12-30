<script lang="ts">
	import ImporterConfigPage from '#lib/importers/ImporterConfigPage.svelte';
	import N26ConfigForm from '#lib/importers/N26ConfigForm.svelte';
</script>

<ImporterConfigPage importerId="n26" title="N26 (CSV)" formComponent={N26ConfigForm} />
