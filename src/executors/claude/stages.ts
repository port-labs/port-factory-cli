import { CLAUDE_EXECUTOR } from './executorId.ts';
import type { FactorySpec, Ref, StageSpec } from '../../spec.ts';
import { stagesByExecutor } from '../../spec.ts';

export { CLAUDE_EXECUTOR } from './executorId.ts';

export const claudeStages = (spec: FactorySpec): StageSpec[] => stagesByExecutor(spec, CLAUDE_EXECUTOR);

export const stageAgentRef = (stage: StageSpec): Ref | undefined => {
	const id = stage.agent_id ?? stage.executor_settings?.agent_id;
	if (typeof id === 'string') {
		return { id };
	}
	return stage.agent ? { name: stage.agent } : undefined;
};

export const stageEnvironmentRef = (stage: StageSpec, spec: FactorySpec): Ref | undefined => {
	const id = stage.environment_id ?? stage.executor_settings?.environment_id;
	if (typeof id === 'string') {
		return { id };
	}
	const name = stage.environment ?? spec.defaults.environment;
	return name ? { name } : undefined;
};

export const needsClaudeTooling = (spec: FactorySpec): boolean =>
	claudeStages(spec).length > 0 ||
	Object.keys(spec.agents).length > 0 ||
	Object.keys(spec.environments).length > 0;