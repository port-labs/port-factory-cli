import type { FactorySpec } from '../../spec.ts';
import { hasExecutionIdentity } from '../../stageSettings.ts';
import { devinStages } from './stages.ts';

/** YAML rules for devin_managed_agent stages (org integration checks stay in preflight). */
export const validateDevinSpec = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	for (const stage of devinStages(spec)) {
		if (!hasExecutionIdentity(stage.executor_settings)) {
			errors.push(
				`Stage "${stage.identifier}" is devin_managed_agent but has no executor_settings.execution_identity; ` +
					'Port cannot mint a session token for Port MCP (runs time out without report_work_item).',
			);
		}
	}
	return errors;
};