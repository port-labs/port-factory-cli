import { optionalEnv, required, type Config } from '../../config.ts';

export type ClaudeConfigExtension = { anthropicApiKey?: string };
export type ClaudeConfigRequired = Config & { anthropicApiKey: string };

export const CLAUDE_CONFIG_EXTENSION_ID = 'claude';

export const extendClaudeConfig = (options: { required: boolean }): ClaudeConfigExtension => {
	if (options.required) {
		return { anthropicApiKey: required('ANTHROPIC_API_KEY') };
	}
	return { anthropicApiKey: optionalEnv('ANTHROPIC_API_KEY') };
};

export const requireClaudeConfig = (config: Config): ClaudeConfigRequired => {
	if (config.anthropicApiKey === undefined || config.anthropicApiKey.length === 0) {
		throw new Error('Missing environment variable ANTHROPIC_API_KEY');
	}
	return config as ClaudeConfigRequired;
};