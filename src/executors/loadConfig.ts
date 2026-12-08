import { loadPortConfig, type Config, type LoadConfigOptions } from '../config.ts';
import { mergeExecutorConfigForIds, mergeExecutorConfigForSpec } from './mergeConfig.ts';

export const loadConfig = (options?: LoadConfigOptions): Config => {
	const base = loadPortConfig();
	if (options === undefined) {
		return base;
	}
	if ('spec' in options) {
		return { ...base, ...mergeExecutorConfigForSpec(options.spec) };
	}
	return {
		...base,
		...mergeExecutorConfigForIds(options.executors, options.requireExtensions ?? true),
	};
};