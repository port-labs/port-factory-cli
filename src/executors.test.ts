import assert from 'node:assert/strict';
import test from 'node:test';

import { EXECUTOR_HANDLERS, activeManagedExecutors, executorPlan } from './executors.ts';
import { DEVIN_EXECUTOR_HANDLER } from './executors/devin/handler.ts';
import { resolveInstallationId } from './stageSettings.ts';
import type { StageSpec } from './spec.ts';

const DEVIN_EXECUTOR = DEVIN_EXECUTOR_HANDLER.executorId!;

const devinOnlySpec = {
	integration: {},
	defaults: { model: 'claude-sonnet-5-5' },
	environments: {},
	agents: {},
	workflows: {},
	blueprints: {},
	service_accounts: {},
	intake: [],
	permissions: {},
	line: {
		identifier: 'x',
		title: 'x',
		stages: [{ identifier: 's', executor: DEVIN_EXECUTOR }],
	},
} as import('./spec.ts').FactorySpec;

test('resolveInstallationId prefers last named stage, else sole install', () => {
	const stages = [
		{ identifier: 'a', executor: DEVIN_EXECUTOR, executor_settings: { installation_id: 'devin' } },
	] as StageSpec[];
	assert.equal(resolveInstallationId(stages, ['other', 'devin']), 'devin');
	assert.equal(resolveInstallationId([], ['only']), 'only');
	assert.equal(resolveInstallationId([], ['a', 'b']), undefined);
});

test('executorPlan turns on Claude path only when Anthropic tooling is needed', () => {
	assert.equal(executorPlan(devinOnlySpec).claude, false);
	assert.deepEqual(activeManagedExecutors(devinOnlySpec), [DEVIN_EXECUTOR]);
});

test('each EXECUTOR_HANDLERS entry with executor id is unique', () => {
	const ids = EXECUTOR_HANDLERS.map((handler) => handler.executorId).filter((id): id is string => id !== undefined);
	assert.equal(new Set(ids).size, ids.length);
});

test('devin handler activates on devin_managed_agent stages', () => {
	assert.equal(DEVIN_EXECUTOR_HANDLER.active(devinOnlySpec), true);
});

test('devin validateSpec requires execution_identity on stages', () => {
	const errors = DEVIN_EXECUTOR_HANDLER.validateSpec(devinOnlySpec);
	assert.match(errors.join('\n'), /execution_identity/);
});