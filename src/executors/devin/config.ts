import { optionalEnv, type Config } from '../../config.ts';

export type DevinConfigExtension = {
	devinApiKey?: string;
	devinOrgId?: string;
	devinApiHost?: string;
};

export const DEVIN_CONFIG_EXTENSION_ID = 'devin';

/** Devin env vars are optional at load time; preflight reports missing setup when needed. */
export const extendDevinConfig = (_options: { required: boolean }): DevinConfigExtension => ({
	devinApiKey: optionalEnv('DEVIN_API_KEY'),
	devinOrgId: optionalEnv('DEVIN_ORG_ID'),
	devinApiHost: optionalEnv('DEVIN_API_HOST'),
});

export const devinConfigFromApp = (config: Config): DevinConfigExtension => ({
	devinApiKey: config.devinApiKey,
	devinOrgId: config.devinOrgId,
	devinApiHost: config.devinApiHost,
});