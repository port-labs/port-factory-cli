import type { FactorySpec, IdLookup, StageSpec } from '../spec.ts';
import { stagesByExecutor } from '../spec.ts';
import { CLAUDE_EXECUTOR_HANDLER } from './claude/handler.ts';
import { CURSOR_EXECUTOR_HANDLER } from './cursor/handler.ts';
import { type ExecutorHandler, type ExecutorPreflightContext, type PreflightResult } from './base.ts';
import { DEVIN_EXECUTOR_HANDLER } from './devin/handler.ts';
import { FACTORY_AI_EXECUTOR_HANDLER } from './factoryAi/handler.ts';
import { FOUNDRY_EXECUTOR_HANDLER } from './foundry/handler.ts';

export { ExecutorHandler, type ExecutorPreflightContext, type PreflightResult } from './base.ts';
export { executorSpecErrors } from './validateSpec.ts';

export const EXECUTOR_HANDLERS: ExecutorHandler[] = [
	CLAUDE_EXECUTOR_HANDLER,
	DEVIN_EXECUTOR_HANDLER,
	CURSOR_EXECUTOR_HANDLER,
	FOUNDRY_EXECUTOR_HANDLER,
	FACTORY_AI_EXECUTOR_HANDLER,
];

export const buildLineStage = (
	stage: StageSpec,
	spec: FactorySpec,
	ids: IdLookup,
	installationId: string,
): StageSpec => {
	for (const handler of EXECUTOR_HANDLERS) {
		if (handler.executorId !== stage.executor) {
			continue;
		}
		const mapped = handler.buildLineStage(stage, spec, ids, installationId);
		if (mapped !== undefined) {
			return mapped;
		}
	}
	return stage;
};

export const runExecutorPreflight = async (
	port: ExecutorPreflightContext['port'],
	spec: FactorySpec,
	portMcpUrl: string,
): Promise<PreflightResult> => {
	const ctx: ExecutorPreflightContext = { port, spec, portMcpUrl };
	const errors: string[] = [];
	const warnings: string[] = [];
	for (const handler of EXECUTOR_HANDLERS) {
		if (!handler.active(spec)) {
			continue;
		}
		const result = await handler.preflight(ctx);
		errors.push(...result.errors);
		warnings.push(...result.warnings);
	}
	return { errors, warnings };
};

export const validateCommandActive = (command: string, spec: FactorySpec): boolean => {
	const handler = EXECUTOR_HANDLERS.find((entry) => entry.validateCommand === command);
	return handler?.active(spec) ?? false;
};

export const runValidateCommandPreflight = async (
	command: string,
	ctx: ExecutorPreflightContext,
): Promise<PreflightResult | undefined> => {
	const handler = EXECUTOR_HANDLERS.find((entry) => entry.validateCommand === command);
	if (handler === undefined) {
		return undefined;
	}
	return handler.validateCommandPreflight(ctx);
};

export type ExecutorPlan = { claude: boolean };

export const executorPlan = (spec: FactorySpec): ExecutorPlan => ({
	claude: CLAUDE_EXECUTOR_HANDLER.active(spec),
});

export const activeManagedExecutors = (spec: FactorySpec): string[] => [
	...new Set(
		EXECUTOR_HANDLERS.flatMap((handler) => {
			if (handler.executorId === undefined) {
				return [];
			}
			return stagesByExecutor(spec, handler.executorId).length > 0 ? [handler.executorId] : [];
		}),
	),
];