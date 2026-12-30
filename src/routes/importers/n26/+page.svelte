<script lang="ts">
	import ImporterConfigPage from '#lib/importers/ImporterConfigPage.svelte';
	import N26ConfigForm from '#lib/importers/N26ConfigForm.svelte';
	import { migrateN26Config, type N26Config } from '#lib/importers/n26';

	function transformLoad(config: unknown): unknown {
		return migrateN26Config(config as N26Config);
	}
</script>

<ImporterConfigPage
	importerId="n26"
	title="N26 (CSV)"
	formComponent={N26ConfigForm}
	{transformLoad}
/>
