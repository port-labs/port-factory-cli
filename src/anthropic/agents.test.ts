import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type Anthropic from '@anthropic-ai/sdk';

import { claudeInstallErrors } from '../executors/claude/install.ts';
import type { PortClient } from '../port/client.ts';
import { loadSpec } from '../spec.ts';
import { knownIdsFromAnthropic } from '../steps/createLine.ts';
import { applyAnthropic, planAnthropic, planAnthropicFromPort } from './agents.ts';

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

const fakePort = (agents: unknown[], environments: unknown[]) =>
	({
		request: async (_method: string, path: string) => {
			if (path === '/v1/blueprints/claude_agent/entities') {
				return { status: 200, body: { entities: agents } };
			}
			if (path === '/v1/blueprints/claude_environment/entities') {
				return { status: 200, body: { entities: environments } };
			}
			return { status: 404, body: {} };
		},
	}) as unknown as PortClient;

test('planAnthropicFromPort resolves synced agents and environments without ANTHROPIC_API_KEY', async () => {
	const port = fakePort(
		[
			{ identifier: 'agent_1', title: 'Builder', properties: { archived: false, version: 3 } },
			{ identifier: 'agent_old', title: 'Builder', properties: { archived: true } },
		],
		[
			{ identifier: 'env_1', title: 'declared-env', properties: { archived: false } },
			{ identifier: 'env_2', title: 'undeclared-env', properties: { archivedAt: null } },
			{ identifier: 'env_archived', title: 'undeclared-env', properties: { archivedAt: '2026-01-01T00:00:00Z' } },
		],
	);
	const spec = await lineSpec({});

	const plan = await planAnthropicFromPort(port, spec, MCP_URL);
	assert.equal(plan.agents.find((a) => a.name === 'Builder')?.action, 'use-existing');
	assert.equal(plan.agents.find((a) => a.name === 'Builder')?.id, 'agent_1');
	assert.equal(plan.environments.find((e) => e.name === 'declared-env')?.id, 'env_1');
	assert.equal(plan.environments.find((e) => e.name === 'undeclared-env')?.id, 'env_2');

	const ids = knownIdsFromAnthropic(plan);
	assert.equal(ids.agents.get('Builder'), 'agent_1');
	assert.equal(ids.environments.get('undeclared-env'), 'env_2');

	const installPlan = { anthropicPlan: plan, installationId: 'claude-mngd-agnts', needsInstall: false, actionsProcessingOff: false };
	assert.deepEqual(claudeInstallErrors(installPlan, undefined, false), []);
});

test('claudeInstallErrors allows dry-run without ANTHROPIC_API_KEY and blocks writes on real install', async () => {
	const port = fakePort([], []);
	const spec = await lineSpec({ agents: { Builder: { description: 'Builds code' } } });
	const plan = await planAnthropicFromPort(port, spec, MCP_URL);
	const installPlan = { anthropicPlan: plan, installationId: 'claude-mngd-agnts', needsInstall: false, actionsProcessingOff: false };

	assert.deepEqual(claudeInstallErrors(installPlan, undefined, true), []);
	const applyErrors = claudeInstallErrors(installPlan, undefined, false);
	assert.equal(applyErrors.length, 1);
	assert.match(applyErrors[0], /ANTHROPIC_API_KEY is required/);
});
