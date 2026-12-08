import type { FactorySpec, IdLookup, StageSpec } from '../../spec.ts';
import { ExecutorHandler } from '../base.ts';
import { buildClaudeLineStage } from './line.ts';
import { CLAUDE_EXECUTOR } from './executorId.ts';
import { needsClaudeTooling } from './stages.ts';
import { CLAUDE_CONFIG_EXTENSION_ID } from './config.ts';
import { validateClaudeSpec } from './validate.ts';

class ClaudeExecutorHandler extends ExecutorHandler {
	readonly executorId = CLAUDE_EXECUTOR;
	readonly configExtensionId = CLAUDE_CONFIG_EXTENSION_ID;

	active(spec: FactorySpec): boolean {
		return needsClaudeTooling(spec);
	}

	override validateSpec(spec: FactorySpec): string[] {
		return validateClaudeSpec(spec);
	}

	override buildLineStage(stage: StageSpec, spec: FactorySpec, ids: IdLookup, installationId: string): StageSpec {
		return buildClaudeLineStage(stage, spec, ids, installationId);
	}
}

export const CLAUDE_EXECUTOR_HANDLER = new ClaudeExecutorHandler();