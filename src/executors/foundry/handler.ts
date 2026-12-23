import { checkExecutorInstallations } from '../../integrations/checkInstallations.ts';
import type { FactorySpec, StageSpec } from '../../spec.ts';
import { stagesByExecutor } from '../../spec.ts';
import { hasExecutionIdentity, nonEmptyString } from '../../stageSettings.ts';
import { ExecutorHandler, type ExecutorPreflightContext, type PreflightResult } from '../base.ts';
import { GIT_ACCESS_TOKEN_SETTING } from '../claude/line.ts';

export const FOUNDRY_EXECUTOR = 'foundry_managed_agent';
export const FOUNDRY_INTEGRATION_TYPE = 'azure';

const foundryStages = (spec: FactorySpec) => stagesByExecutor(spec, FOUNDRY_EXECUTOR);

const validateFoundrySpec = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	for (const stage of foundryStages(spec)) {
		if (nonEmptyString(stage.executor_settings, 'project_arm_id') === undefined) {
			errors.push(`Stage "${stage.identifier}" is ${FOUNDRY_EXECUTOR} but has no executor_settings.project_arm_id.`);
		}
		if (nonEmptyString(stage.executor_settings, 'agent_id') === undefined) {
			errors.push(`Stage "${stage.identifier}" is ${FOUNDRY_EXECUTOR} but has no executor_settings.agent_id.`);
		}
	}
	return errors;
};

const buildFoundryLineStage = (stage: StageSpec, spec: FactorySpec): StageSpec | undefined => {
	const gitAccessToken = spec.github?.token_secret;
	if (gitAccessToken === undefined || stage.executor_settings?.[GIT_ACCESS_TOKEN_SETTING] !== undefined) {
		return undefined;
	}
	return {
		...stage,
		executor_settings: {
			...stage.executor_settings,
			[GIT_ACCESS_TOKEN_SETTING]: gitAccessToken,
		},
	};
};

class FoundryExecutorHandler extends ExecutorHandler {
	readonly executorId = FOUNDRY_EXECUTOR;

	active(spec: FactorySpec): boolean {
		return foundryStages(spec).length > 0;
	}

	override validateSpec(spec: FactorySpec): string[] {
		return validateFoundrySpec(spec);
	}

	override buildLineStage(stage: StageSpec, spec: FactorySpec): StageSpec | undefined {
		return buildFoundryLineStage(stage, spec);
	}

	override async preflight(ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		const stages = foundryStages(ctx.spec);
		const errors = await checkExecutorInstallations(ctx.port, stages, {
			executor: FOUNDRY_EXECUTOR,
			integrationType: FOUNDRY_INTEGRATION_TYPE,
			integrationLabel: 'Azure',
		});
		const warnings: string[] = [];
		for (const stage of stages) {
			if (stage.executor_settings?.enable_port_mcp !== false && !hasExecutionIdentity(stage.executor_settings)) {
				warnings.push(
					`Stage "${stage.identifier}" is ${FOUNDRY_EXECUTOR} without executor_settings.execution_identity; ` +
						'set a service account so Port can mint a Port MCP token for report_work_item (or set enable_port_mcp: false if Port MCP is configured elsewhere).',
				);
			}
		}
		return { errors, warnings };
	}
}

export const FOUNDRY_EXECUTOR_HANDLER = new FoundryExecutorHandler();
