import assert from 'node:assert/strict';
import test from 'node:test';

import type { FactorySpec, IdLookup, StageSpec } from '../../spec.ts';
import { buildLine } from '../../steps/createLine.ts';
import { CLAUDE_EXECUTOR } from './executorId.ts';
import { GIT_ACCESS_TOKEN_SETTING, buildClaudeLineStage } from './line.ts';

const IDS: IdLookup = {
	agents: new Map([['coder', 'agent_1']]),
	environments: new Map([['factory', 'env_1']]),
};

const makeSpec = (stages: StageSpec[], github?: FactorySpec['github']): FactorySpec => ({
	integration: {},
	defaults: { model: 'claude-sonnet-5-5', environment: 'factory' },
	environments: {},
	agents: {},
	workflows: {},
	blueprints: {},
	intake: [],
	permissions: {},
	service_accounts: {},
	...(github !== undefined && { github }),
	line: {
		identifier: 'bug',
		title: 'Bugs',
		stages,
	},
});

const claudeStage = (extra: Partial<StageSpec> = {}): StageSpec => ({
	identifier: 'fix',
	executor: CLAUDE_EXECUTOR,
	agent: 'coder',
	...extra,
});

test('buildClaudeLineStage omits git_access_token when github.token_secret is not configured', () => {
	const stage = claudeStage();
	const built = buildClaudeLineStage(stage, makeSpec([stage]), IDS, 'claude-mngd-agnts');

	assert.equal(built.executor_settings?.agent_id, 'agent_1');
	assert.equal(built.executor_settings?.environment_id, 'env_1');
	assert.equal(built.executor_settings?.installation_id, 'claude-mngd-agnts');
	assert.equal(GIT_ACCESS_TOKEN_SETTING in (built.executor_settings ?? {}), false);
});

test('buildClaudeLineStage injects git_access_token from github.token_secret', () => {
	const stage = claudeStage();
	const spec = makeSpec([stage], { token_secret: '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN', mcp: false });
	const built = buildClaudeLineStage(stage, spec, IDS, 'claude-mngd-agnts');

	assert.equal(built.executor_settings?.[GIT_ACCESS_TOKEN_SETTING], '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN');
});

test('buildClaudeLineStage preserves an explicit stage-level git_access_token', () => {
	const stage = claudeStage({
		executor_settings: { [GIT_ACCESS_TOKEN_SETTING]: 'STAGE_SPECIFIC_TOKEN' },
	});
	const spec = makeSpec([stage], { token_secret: '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN', mcp: false });
	const built = buildClaudeLineStage(stage, spec, IDS, 'claude-mngd-agnts');

	assert.equal(built.executor_settings?.[GIT_ACCESS_TOKEN_SETTING], 'STAGE_SPECIFIC_TOKEN');
});

test('buildLine injects git_access_token only on Claude stages', () => {
	const stages: StageSpec[] = [
		claudeStage({ identifier: 'fix' }),
		{ identifier: 'review', executor: 'none', executor_settings: {} },
	];
	const spec = makeSpec(stages, { token_secret: '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN', mcp: false });
	const line = buildLine(spec, IDS, 'claude-mngd-agnts');

	const claudeSettings = line.stages[0]?.executor_settings as Record<string, unknown>;
	const noneSettings = line.stages[1]?.executor_settings as Record<string, unknown>;
	assert.equal(claudeSettings[GIT_ACCESS_TOKEN_SETTING], '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN');
	assert.equal(GIT_ACCESS_TOKEN_SETTING in noneSettings, false);
});
