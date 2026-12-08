import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import { CLAUDE_EXECUTOR } from './executors/claude/stages.ts';
import { loadSpec } from './spec.ts';
import { hasExecutionIdentity } from './stageSettings.ts';

const EXAMPLES_DIR = new URL('../examples', import.meta.url).pathname;
const PRIMARY_LINE_EXAMPLES = ['bug-line.yaml', 'vulnerability-line.yaml', 'feature-line.yaml'] as const;

test('every YAML file in examples/ passes loadSpec validation', async () => {
	const files = (await readdir(EXAMPLES_DIR)).filter((name) => name.endsWith('.yaml')).sort();
	assert.ok(files.length > 0, 'expected at least one YAML file in examples/');
	for (const file of files) {
		const spec = await loadSpec(join(EXAMPLES_DIR, file));
		assert.ok(spec, `${file} should parse into a valid FactorySpec`);
	}
});

test('primary line examples declare agents, set execution_identity, and wire checkpoints cleanly', async () => {
	const seenLineIds = new Set<string>();
	const seenAgentNames = new Set<string>();

	for (const file of PRIMARY_LINE_EXAMPLES) {
		const spec = await loadSpec(join(EXAMPLES_DIR, file));
		assert.ok(spec.line, `${file} must define a line`);
		assert.ok(!seenLineIds.has(spec.line.identifier), `duplicate line identifier "${spec.line.identifier}" in ${file}`);
		seenLineIds.add(spec.line.identifier);

		for (const agentName of Object.keys(spec.agents)) {
			assert.ok(!seenAgentNames.has(agentName), `duplicate agent name "${agentName}" across primary examples`);
			seenAgentNames.add(agentName);
		}

		const priorStageIds = new Set<string>();
		for (const stage of spec.line.stages) {
			if (stage.executor === CLAUDE_EXECUTOR) {
				assert.ok(stage.agent && stage.agent in spec.agents, `${file}: stage "${stage.identifier}" must reference a declared agent`);
				assert.ok(
					hasExecutionIdentity(stage.executor_settings),
					`${file}: Claude stage "${stage.identifier}" must set executor_settings.execution_identity`,
				);
			}

			const checkpoints = Array.isArray(stage.checkpoints) ? (stage.checkpoints as Record<string, unknown>[]) : [];
			for (const checkpoint of checkpoints) {
				if (typeof checkpoint.reject_to === 'string') {
					assert.ok(
						priorStageIds.has(checkpoint.reject_to),
						`${file}: stage "${stage.identifier}" checkpoint "${String(checkpoint.identifier)}" reject_to "${checkpoint.reject_to}" must reference an earlier stage`,
					);
				}
			}

			priorStageIds.add(stage.identifier);
		}
	}
});
