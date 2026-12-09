import { checkExecutorInstallations } from '../../integrations/checkInstallations.ts';
import type { FactorySpec } from '../../spec.ts';
import { stagesByExecutor } from '../../spec.ts';
import { nonEmptyString } from '../../stageSettings.ts';
import { ExecutorHandler, type ExecutorPreflightContext, type PreflightResult } from '../base.ts';

export const FACTORY_AI_EXECUTOR = 'factory_ai_managed_agent';
export const FACTORY_AI_INTEGRATION_TYPE = 'factory-ai';

const factoryAiStages = (spec: FactorySpec) => stagesByExecutor(spec, FACTORY_AI_EXECUTOR);

const validateFactoryAiSpec = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	for (const stage of factoryAiStages(spec)) {
		const hasEnvironment = nonEmptyString(stage.executor_settings, 'environment_id') !== undefined;
		const hasComputer = nonEmptyString(stage.executor_settings, 'computer_id') !== undefined;
		if (!hasEnvironment && !hasComputer) {
			errors.push(
				`Stage "${stage.identifier}" is ${FACTORY_AI_EXECUTOR} but sets neither executor_settings.environment_id ` +
					'nor executor_settings.computer_id; set one so the Droid knows where to run.',
			);
		} else if (hasEnvironment && hasComputer) {
			errors.push(
				`Stage "${stage.identifier}" is ${FACTORY_AI_EXECUTOR} and sets both executor_settings.environment_id ` +
					'and executor_settings.computer_id; set only one.',
			);
		}
	}
	return errors;
};

class FactoryAiExecutorHandler extends ExecutorHandler {
	readonly executorId = FACTORY_AI_EXECUTOR;

	active(spec: FactorySpec): boolean {
		return factoryAiStages(spec).length > 0;
	}

	override validateSpec(spec: FactorySpec): string[] {
		return validateFactoryAiSpec(spec);
	}

	override async preflight(ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		const errors = await checkExecutorInstallations(ctx.port, factoryAiStages(ctx.spec), {
			executor: FACTORY_AI_EXECUTOR,
			integrationType: FACTORY_AI_INTEGRATION_TYPE,
			integrationLabel: 'Factory.ai',
		});
		return { errors, warnings: [] };
	}
}

export const FACTORY_AI_EXECUTOR_HANDLER = new FactoryAiExecutorHandler();
