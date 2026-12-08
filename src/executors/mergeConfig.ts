import type { FactorySpec } from '../spec.ts';
import { CLAUDE_CONFIG_EXTENSION_ID, extendClaudeConfig } from './claude/config.ts';
import { DEVIN_CONFIG_EXTENSION_ID, extendDevinConfig } from './devin/config.ts';
import { EXECUTOR_HANDLERS } from './registry.ts';

type ConfigExtender = (options: { required: boolean }) => Record<string, unknown>;

const EXTENDERS: Record<string, ConfigExtender> = {
	[CLAUDE_CONFIG_EXTENSION_ID]: extendClaudeConfig,
	[DEVIN_CONFIG_EXTENSION_ID]: extendDevinConfig,
};

const mergeFromHandlers = (requiredFor: (extensionId: string) => boolean): Record<string, unknown> => {
	const merged: Record<string, unknown> = {};
	for (const handler of EXECUTOR_HANDLERS) {
		const id = handler.configExtensionId;
		if (id === undefined) {
			continue;
		}
		const extend = EXTENDERS[id];
		if (extend === undefined) {
			throw new Error(`No config extension registered for executor "${id}"`);
		}
		Object.assign(merged, extend({ required: requiredFor(id) }));
	}
	return merged;
};

/** Active handlers get `required: true` on their extension when `active(spec)`. */
export const mergeExecutorConfigForSpec = (spec: FactorySpec): Record<string, unknown> => {
	const requiredIds = new Set(
		EXECUTOR_HANDLERS.filter((handler) => handler.configExtensionId !== undefined && handler.active(spec)).map(
			(handler) => handler.configExtensionId!,
		),
	);
	return mergeFromHandlers((id) => requiredIds.has(id));
};

/** CLI paths that know the executor without a YAML spec (e.g. template → claude). */
export const mergeExecutorConfigForIds = (executorIds: string[], requireExtensions: boolean): Record<string, unknown> => {
	const idSet = new Set(executorIds);
	return mergeFromHandlers((id) => requireExtensions && idSet.has(id));
};