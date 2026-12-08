import { z } from 'zod';

import type { FactorySpec, IdLookup, StageSpec } from '../../spec.ts';
import { CLAUDE_EXECUTOR, stageAgentRef, stageEnvironmentRef } from './stages.ts';

const resolve = (ref: { name: string } | { id: string } | undefined, ids: Map<string, string>) => {
	if (!ref) {
		return undefined;
	}
	return 'id' in ref ? ref.id : (ids.get(ref.name) ?? `<new:${ref.name}>`);
};

export const buildClaudeLineStage = (
	stage: StageSpec,
	spec: FactorySpec,
	ids: IdLookup,
	installationId: string,
): StageSpec => {
	const {
		agent: _agent,
		agent_id: _agentId,
		environment: _environment,
		environment_id: _environmentId,
		session,
		installation_id,
		executor_settings,
		...rest
	} = stage;
	return {
		...rest,
		executor_settings: {
			...executor_settings,
			agent_id: resolve(stageAgentRef(stage), ids.agents),
			environment_id: resolve(stageEnvironmentRef(stage, spec), ids.environments),
			installation_id: installation_id ?? executor_settings?.installation_id ?? installationId,
			...(session !== undefined && { session }),
		},
	};
};

type LineStage = Record<string, unknown>;

/** Agent ids the line's Claude stages point at. */
export const claudeLineAgentIds = (stages: LineStage[]): string[] => {
	const ids = new Set<string>();
	for (const stage of stages) {
		const settings = z.object({ agent_id: z.string() }).safeParse(stage.executor_settings);
		if (stage.executor === CLAUDE_EXECUTOR && settings.success) {
			ids.add(settings.data.agent_id);
		}
	}
	return [...ids];
};