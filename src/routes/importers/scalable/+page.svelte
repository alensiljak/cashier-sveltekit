<script lang="ts">
	import ImporterConfigPage from '#lib/importers/ImporterConfigPage.svelte';
	import ScalableConfigForm from '#lib/importers/scalable/ScalableConfigForm.svelte';
	import { clearAuth } from '#lib/importers/scalable/auth';
</script>

<ImporterConfigPage
	importerId="scalable"
	title="Scalable Capital"
	formComponent={ScalableConfigForm}
	afterReset={clearAuth}
/>
