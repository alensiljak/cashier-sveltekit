/**
 * Scalable Capital importer configuration. JSON-serializable, stored in the
 * user settings under `importer.scalable`, so it syncs between devices and is
 * part of backups.
 *
 * The MCP access token is deliberately NOT part of this config: it is a
 * credential and lives in device-only settings (see token.ts), so it is never
 * exported or synced.
 *
 * Shared and exported as plain text: never add a secret here (see importers/config.ts).
 *
 * Account templates may contain `{currency}`, `{symbol}` (the book symbol,
 * with `.` and `_` written as `-`; see importers/templates.ts) and `{broker}`
 * (the configured broker name). Extends the shared distribution config base:
 * account derivation delegates to the shared account resolution, where unset
 * templates fall back to the common defaults and heuristics.
 */
import type { AccountRole } from '#lib/accountResolution/resolution';
import type { DistributionConfig } from '../distribution';

export interface ScalableConfig extends DistributionConfig {
	/** Broker portfolio to read. Needed only when the account has several. */
	portfolioId?: string;
}

/**
 * The account templates Scalable ships, as the built-in-defaults layer of the
 * shared resolution (below the common defaults). Never written into a saved config.
 */
export const scalableBuiltInDefaults = {
	cash: 'Assets:Investments:Scalable:Cash-{currency}',
	distribution: 'Income:Investments:Dividend:Scalable:{symbol}'
} as const satisfies Partial<Record<AccountRole, string>>;

/**
 * The default config seeds no account templates: the shared-role templates
 * (cash, distribution, payee) live in the built-in-defaults layer of the shared
 * resolution and are never written into a saved config, so the common defaults
 * apply to a freshly configured importer.
 */
export const scalableDefaultConfig: ScalableConfig = {
	symbols: []
};
