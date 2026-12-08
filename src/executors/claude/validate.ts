import type { FactorySpec } from '../../spec.ts';
import { CLAUDE_EXECUTOR, claudeStages, stageAgentRef, stageEnvironmentRef } from './stages.ts';

/** Anthropic metadata values are strings of at most 512 characters. */
const METADATA_VALUE_MAX = 512;

export const validateClaudeSpec = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	if (!spec.line && (Object.keys(spec.agents).length > 0 || Object.keys(spec.environments).length > 0)) {
		errors.push('agents and environments require line');
	}
	for (const [name, agent] of Object.entries(spec.agents)) {
		if ((agent.skills ?? []).join(',').length > METADATA_VALUE_MAX) {
			errors.push(`Agent "${name}": its skills joined by commas are longer than ${METADATA_VALUE_MAX} characters`);
		}
	}
	for (const stage of claudeStages(spec)) {
		if (stage.agent && stage.agent_id) {
			errors.push(`Stage "${stage.identifier}": set either agent or agent_id, not both`);
		}
		if (stage.environment && stage.environment_id) {
			errors.push(`Stage "${stage.identifier}": set either environment or environment_id, not both`);
		}
		if (!stageAgentRef(stage)) {
			errors.push(`Stage "${stage.identifier}": a ${CLAUDE_EXECUTOR} stage needs agent or agent_id`);
		}
		if (!stageEnvironmentRef(stage, spec)) {
			errors.push(
				`Stage "${stage.identifier}": a ${CLAUDE_EXECUTOR} stage needs environment, environment_id or defaults.environment`,
			);
		}
	}
	return errors;
};