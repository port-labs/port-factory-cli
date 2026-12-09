import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import { CLAUDE_EXECUTOR } from './executors/claude/stages.ts';
import { loadSpec } from './spec.ts';
import { hasExecutionIdentity } from './stageSettings.ts';
import { buildLine } from './steps/createLine.ts';

const EXAMPLES_DIR = new URL('../examples', import.meta.url).pathname;

test('every YAML file in examples/ passes loadSpec validation', async () => {
	const files = (await readdir(EXAMPLES_DIR)).filter((name) => name.endsWith('.yaml')).sort();
	assert.ok(files.length > 0, 'expected at least one YAML file in examples/');
	for (const file of files) {
		const spec = await loadSpec(join(EXAMPLES_DIR, file));
		assert.ok(spec, `${file} should parse into a valid FactorySpec`);
	}
});

test('examples/bug-line.yaml declares agents, execution_identity, and valid stage wiring', async () => {
	const spec = await loadSpec(join(EXAMPLES_DIR, 'bug-line.yaml'));
	assert.ok(spec.line, 'bug-line.yaml must define a line');
	assert.equal(spec.line.identifier, 'bug');
	assert.deepEqual(
		spec.line.stages.map((stage) => stage.identifier),
		['triage', 'fix', 'release'],
	);

	const priorStageIds = new Set<string>();
	for (const stage of spec.line.stages) {
		if (stage.executor === CLAUDE_EXECUTOR) {
			assert.ok(
				stage.agent && stage.agent in spec.agents,
				`stage "${stage.identifier}" must reference a declared agent`,
			);
			assert.ok(
				hasExecutionIdentity(stage.executor_settings),
				`Claude stage "${stage.identifier}" must set executor_settings.execution_identity`,
			);
		}
		if (stage.executor === 'custom_workflow') {
			assert.equal(
				stage.executor_settings?.mode,
				'subworkflow',
				`custom_workflow stage "${stage.identifier}" must use mode: subworkflow`,
			);
		}

		const checkpoints = Array.isArray(stage.checkpoints) ? (stage.checkpoints as Record<string, unknown>[]) : [];
		for (const checkpoint of checkpoints) {
			if (typeof checkpoint.reject_to === 'string') {
				assert.ok(
					priorStageIds.has(checkpoint.reject_to),
					`stage "${stage.identifier}" checkpoint "${String(checkpoint.identifier)}" reject_to "${checkpoint.reject_to}" must reference an earlier stage`,
				);
			}
		}
		priorStageIds.add(stage.identifier);
	}

	const compiled = buildLine(spec, { agents: new Map(), environments: new Map() }, 'claude-mngd-agnts');
	assert.equal(compiled.identifier, 'bug');
	assert.equal(compiled.stages.length, 3);
});
