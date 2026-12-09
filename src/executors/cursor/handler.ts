import { checkExecutorInstallations } from '../../integrations/checkInstallations.ts';
import type { FactorySpec } from '../../spec.ts';
import { stagesByExecutor } from '../../spec.ts';
import { hasExecutionIdentity, nonEmptyString } from '../../stageSettings.ts';
import { ExecutorHandler, type ExecutorPreflightContext, type PreflightResult } from '../base.ts';

export const CURSOR_EXECUTOR = 'cursor_managed_agent';
export const CURSOR_INTEGRATION_TYPE = 'cursor-cloud-agents';

const cursorStages = (spec: FactorySpec) => stagesByExecutor(spec, CURSOR_EXECUTOR);

const validateCursorSpec = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	for (const stage of cursorStages(spec)) {
		const hasRepo = nonEmptyString(stage.executor_settings, 'repository') !== undefined;
		const hasPr = nonEmptyString(stage.executor_settings, 'prUrl') !== undefined;
		if (!hasRepo && !hasPr) {
			errors.push(
				`Stage "${stage.identifier}" is ${CURSOR_EXECUTOR} but sets neither executor_settings.repository ` +
					'nor executor_settings.prUrl; set one so the Cursor agent knows where to work.',
			);
		}
		if (!hasExecutionIdentity(stage.executor_settings)) {
			errors.push(
				`Stage "${stage.identifier}" is ${CURSOR_EXECUTOR} but has no executor_settings.execution_identity; ` +
					'Port cannot inject Port MCP into the Cursor agent (runs time out without report_work_item).',
			);
		}
	}
	return errors;
};

class CursorExecutorHandler extends ExecutorHandler {
	readonly executorId = CURSOR_EXECUTOR;

	active(spec: FactorySpec): boolean {
		return cursorStages(spec).length > 0;
	}

	override validateSpec(spec: FactorySpec): string[] {
		return validateCursorSpec(spec);
	}

	override async preflight(ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		const errors = await checkExecutorInstallations(ctx.port, cursorStages(ctx.spec), {
			executor: CURSOR_EXECUTOR,
			integrationType: CURSOR_INTEGRATION_TYPE,
			integrationLabel: 'Cursor Cloud Agents',
		});
		return { errors, warnings: [] };
	}
}

export const CURSOR_EXECUTOR_HANDLER = new CursorExecutorHandler();
