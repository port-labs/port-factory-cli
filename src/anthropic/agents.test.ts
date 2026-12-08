import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type Anthropic from '@anthropic-ai/sdk';

import { loadSpec } from '../spec.ts';
import { applyAnthropic, planAnthropic } from './agents.ts';

const MCP_URL = 'https://mcp.port.io/v1';

type Call = { method: string; id?: string; params: unknown };

const fakeClient = (environments: { id: string; name: string }[]) => {
	const calls: Call[] = [];
	const list = <T>(items: T[]) =>
		(async function* () {
			yield* items;
		})();
	const client = {
		beta: {
			agents: {
				list: () => list([]),
				create: async (params: unknown) => {
					calls.push({ method: 'agents.create', params });
					return { id: 'agent_new' };
				},
				update: async (id: string, params: unknown) => {
					calls.push({ method: 'agents.update', id, params });
				},
			},
			environments: {
				list: () => list(environments.map((environment) => ({ ...environment, archived_at: null }))),
				create: async (params: unknown) => {
					calls.push({ method: 'environments.create', params });
					return { id: 'env_new' };
				},
				update: async (id: string, params: unknown) => {
					calls.push({ method: 'environments.update', id, params });
				},
			},
		},
	};
	return { client: client as unknown as Anthropic, calls };
};

const CONFIG = {
	type: 'cloud',
	packages: { type: 'packages', go: ['github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.15.0'] },
	networking: { type: 'limited', allow_package_managers: true },
};

/** Loads a spec the way install does, from a file (JSON is valid YAML). */
const parseSpec = async (raw: unknown) => {
	const dir = await mkdtemp(join(tmpdir(), 'factory-cli-agents-'));
	try {
		const path = join(dir, 'line.yml');
		await writeFile(path, JSON.stringify(raw));
		return await loadSpec(path);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};

const lineSpec = (extra: Record<string, unknown>) =>
	parseSpec({
		defaults: { model: 'claude-sonnet-5-5' },
		line: {
			identifier: 'test_line',
			title: 'Test line',
			stages: [
				{
					identifier: 'build',
					executor: 'claude_managed_agent',
					agent: 'Builder',
					environment: 'declared-env',
					executor_settings: {},
					max_tries: 1,
				},
				{
					identifier: 'check',
					executor: 'claude_managed_agent',
					agent: 'Builder',
					environment: 'undeclared-env',
					executor_settings: {},
					max_tries: 1,
				},
			],
		},
		...extra,
	});

test('an existing declared environment is updated to the YAML config', async () => {
	const { client, calls } = fakeClient([{ id: 'env_declared', name: 'declared-env' }]);
	const spec = await lineSpec({ environments: { 'declared-env': { scope: 'organization', config: CONFIG } } });

	const plan = await planAnthropic(client, spec, MCP_URL);
	const declared = plan.environments.find((environment) => environment.name === 'declared-env');
	assert.equal(declared?.action, 'update');
	assert.equal(declared?.id, 'env_declared');

	const ids = await applyAnthropic(client, plan);
	assert.equal(ids.environments.get('declared-env'), 'env_declared');
	assert.deepEqual(
		calls.filter((call) => call.method.startsWith('environments.')),
		[
			{ method: 'environments.update', id: 'env_declared', params: { config: CONFIG, scope: 'organization' } },
			{
				method: 'environments.create',
				params: { name: 'undeclared-env', config: { type: 'cloud', networking: { type: 'unrestricted' } } },
			},
		],
	);
});

test('an existing environment the YAML only references is reused as it is', async () => {
	const { client, calls } = fakeClient([
		{ id: 'env_declared', name: 'declared-env' },
		{ id: 'env_undeclared', name: 'undeclared-env' },
	]);
	const spec = await lineSpec({ environments: { 'declared-env': { config: CONFIG } } });

	const plan = await planAnthropic(client, spec, MCP_URL);
	const undeclared = plan.environments.find((environment) => environment.name === 'undeclared-env');
	assert.equal(undeclared?.action, 'use-existing');

	const ids = await applyAnthropic(client, plan);
	assert.equal(ids.environments.get('undeclared-env'), 'env_undeclared');
	assert.deepEqual(
		calls.filter((call) => call.method.startsWith('environments.')).map((call) => [call.method, call.id]),
		[['environments.update', 'env_declared']],
	);
});
