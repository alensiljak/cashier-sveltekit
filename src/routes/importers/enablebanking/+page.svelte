<script lang="ts">
	import ImporterConfigPage from '#lib/importers/ImporterConfigPage.svelte';
	import EnableBankingConfigForm from '#lib/importers/enablebanking/EnableBankingConfigForm.svelte';
	import { loadCredentials } from '#lib/importers/enablebanking/auth';
	import { EnableBankingClient } from '#lib/importers/enablebanking/api';
	import {
		describeFailures,
		disconnectEnableBanking
	} from '#lib/importers/enablebanking/connection';

	/** Revoke the bank consents before the config reset; a failure aborts the reset. */
	async function beforeReset(): Promise<void> {
		const credentials = await loadCredentials();
		const failures = await disconnectEnableBanking(
			credentials ? new EnableBankingClient({ credentials }) : null
		);
		if (failures.length) throw new Error(describeFailures(failures));
	}
</script>

<ImporterConfigPage
	importerId="enablebanking"
	title="Enable Banking"
	formComponent={EnableBankingConfigForm}
	{beforeReset}
/>
