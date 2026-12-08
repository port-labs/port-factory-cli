import type { FactorySpec } from '../spec.ts';
import { EXECUTOR_HANDLERS } from './registry.ts';

/** Collect YAML validation errors from every active executor handler. */
export const executorSpecErrors = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	for (const handler of EXECUTOR_HANDLERS) {
		if (handler.active(spec)) {
			errors.push(...handler.validateSpec(spec));
		}
	}
	return errors;
};