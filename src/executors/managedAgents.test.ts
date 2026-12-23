import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import http from 'node:http';
import test from 'node:test';
import { promisify } from 'node:util';

import { activeManagedExecutors, executorPlan, runExecutorPreflight } from '../executors.ts';
import { PortClient } from '../port/client.ts';
import { type FactorySpec, type StageSpec, loadSpec } from '../spec.ts';
import { GIT_ACCESS_TOKEN_SETTING, buildLine } from '../steps/createLine.ts';
import { CURSOR_EXECUTOR, CURSOR_EXECUTOR_HANDLER, CURSOR_INTEGRATION_TYPE } from './cursor/handler.ts';
import {
	FACTORY_AI_EXECUTOR,
	FACTORY_AI_EXECUTOR_HANDLER,
	FACTORY_AI_INTEGRATION_TYPE,
} from './factoryAi/handler.ts';
import { FOUNDRY_EXECUTOR, FOUNDRY_EXECUTOR_HANDLER, FOUNDRY_INTEGRATION_TYPE } from './foundry/handler.ts';

const execFile = promisify(execFileCb);

const IDENTITY = { type: 'service_account', identifier: 'bot@serviceaccounts.getport.io' };

const makeSpec = (stages: StageSpec[], github?: FactorySpec['github']): FactorySpec => ({
	integration: {},
	defaults: { model: 'claude-sonnet-5-5' },
	environments: {},
	agents: {},
	workflows: {},
	blueprints: {},
	intake: [],
	permissions: {},
	service_accounts: {},
	...(github !== undefined && { github }),
	line: {
		identifier: 'demo',
		title: 'Demo',
		stages,
	},
});

const withMockPort = async <T>(
	routes: Record<string, unknown>,
	run: (port: PortClient, baseUrl: string) => Promise<T>,
): Promise<T> => {
	const server = http.createServer((req, res) => {
		const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
		const key = `${req.method} ${path}`;
		const body = routes[key];
		if (body === undefined) {
			res.writeHead(404, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ ok: false }));
			return;
		}
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify(body));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	assert.ok(address && typeof address === 'object');
	const baseUrl = `http://127.0.0.1:${address.port}`;
	try {
		const port = new PortClient(baseUrl, 'client-id', 'client-secret');
		return await run(port, baseUrl);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
};

const authRoute = {
	'POST /v1/auth/access_token': { ok: true, accessToken: 'test-token', expiresIn: 3600 },
};

test('example line files for Cursor, Foundry, and Factory.ai load and activate only their executor', async () => {
	const cases: [string, string][] = [
		['examples/cursor-line.yaml', CURSOR_EXECUTOR],
		['examples/foundry-line.yaml', FOUNDRY_EXECUTOR],
		['examples/factory-ai-line.yaml', FACTORY_AI_EXECUTOR],
	];
	for (const [file, expectedExecutor] of cases) {
		const spec = await loadSpec(file);
		assert.equal(executorPlan(spec).claude, false, `${file} should not require Claude tooling`);
		assert.deepEqual(activeManagedExecutors(spec), [expectedExecutor]);
	}
});

test('cursor validateSpec checks repository/prUrl and execution_identity', () => {
	const missingBoth = makeSpec([{ identifier: 's', executor: CURSOR_EXECUTOR, executor_settings: {} }]);
	const errors = CURSOR_EXECUTOR_HANDLER.validateSpec(missingBoth);
	assert.equal(errors.length, 2);
	assert.match(errors[0]!, /repository.*prUrl/);
	assert.match(errors[1]!, /execution_identity/);

	const withRepo = makeSpec([
		{
			identifier: 's',
			executor: CURSOR_EXECUTOR,
			executor_settings: { repository: 'https://github.com/org/repo', execution_identity: IDENTITY },
		},
	]);
	assert.deepEqual(CURSOR_EXECUTOR_HANDLER.validateSpec(withRepo), []);

	const withPr = makeSpec([
		{
			identifier: 's',
			executor: CURSOR_EXECUTOR,
			executor_settings: { prUrl: 'https://github.com/org/repo/pull/1', execution_identity: IDENTITY },
		},
	]);
	assert.deepEqual(CURSOR_EXECUTOR_HANDLER.validateSpec(withPr), []);
});

test('foundry validateSpec requires project_arm_id and agent_id', () => {
	const missing = makeSpec([{ identifier: 's', executor: FOUNDRY_EXECUTOR, executor_settings: {} }]);
	const errors = FOUNDRY_EXECUTOR_HANDLER.validateSpec(missing);
	assert.equal(errors.length, 2);
	assert.match(errors[0]!, /project_arm_id/);
	assert.match(errors[1]!, /agent_id/);

	const valid = makeSpec([
		{
			identifier: 's',
			executor: FOUNDRY_EXECUTOR,
			executor_settings: { project_arm_id: '/subscriptions/sub/projects/p', agent_id: 'agent-1' },
		},
	]);
	assert.deepEqual(FOUNDRY_EXECUTOR_HANDLER.validateSpec(valid), []);
});

test('foundry buildLineStage injects git_access_token from github.token_secret unless explicitly set', () => {
	const ids = { agents: new Map<string, string>(), environments: new Map<string, string>() };
	const stage: StageSpec = {
		identifier: 'impl',
		executor: FOUNDRY_EXECUTOR,
		executor_settings: { project_arm_id: '/subscriptions/sub/projects/p', agent_id: 'agent-1' },
	};

	const withoutGithub = buildLine(makeSpec([stage]), ids, '');
	const settingsWithout = withoutGithub.stages[0]?.executor_settings as Record<string, unknown>;
	assert.equal(GIT_ACCESS_TOKEN_SETTING in settingsWithout, false);

	const withGithub = buildLine(
		makeSpec([stage], { token_secret: '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN', mcp: false }),
		ids,
		'',
	);
	const settingsWith = withGithub.stages[0]?.executor_settings as Record<string, unknown>;
	assert.equal(settingsWith[GIT_ACCESS_TOKEN_SETTING], '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN');

	const explicit = buildLine(
		makeSpec(
			[
				{
					...stage,
					executor_settings: { ...stage.executor_settings, [GIT_ACCESS_TOKEN_SETTING]: 'EXPLICIT_TOKEN' },
				},
			],
			{ token_secret: '__GITHUB_OCEAN_INST_ORG_ACCESS_TOKEN', mcp: false },
		),
		ids,
		'',
	);
	const settingsExplicit = explicit.stages[0]?.executor_settings as Record<string, unknown>;
	assert.equal(settingsExplicit[GIT_ACCESS_TOKEN_SETTING], 'EXPLICIT_TOKEN');
});

test('factory_ai validateSpec requires exactly one of environment_id or computer_id', () => {
	const neither = makeSpec([{ identifier: 's', executor: FACTORY_AI_EXECUTOR, executor_settings: {} }]);
	assert.match(FACTORY_AI_EXECUTOR_HANDLER.validateSpec(neither).join('\n'), /neither.*environment_id.*computer_id/);

	const both = makeSpec([
		{
			identifier: 's',
			executor: FACTORY_AI_EXECUTOR,
			executor_settings: { environment_id: 'env_1', computer_id: 'comp_1' },
		},
	]);
	assert.match(FACTORY_AI_EXECUTOR_HANDLER.validateSpec(both).join('\n'), /both.*environment_id.*computer_id/);

	const envOnly = makeSpec([
		{ identifier: 's', executor: FACTORY_AI_EXECUTOR, executor_settings: { environment_id: 'env_1' } },
	]);
	assert.deepEqual(FACTORY_AI_EXECUTOR_HANDLER.validateSpec(envOnly), []);

	const compOnly = makeSpec([
		{ identifier: 's', executor: FACTORY_AI_EXECUTOR, executor_settings: { computer_id: 'comp_1' } },
	]);
	assert.deepEqual(FACTORY_AI_EXECUTOR_HANDLER.validateSpec(compOnly), []);
});

test('cursor preflight checks installation presence, mismatch, ambiguity, and actionsProcessingEnabled', async () => {
	const stage = (installation_id?: string): StageSpec => ({
		identifier: 's',
		executor: CURSOR_EXECUTOR,
		executor_settings: {
			repository: 'https://github.com/org/repo',
			execution_identity: IDENTITY,
			...(installation_id !== undefined && { installation_id }),
		},
	});

	await withMockPort(
		{ ...authRoute, 'GET /v1/integration': { ok: true, integrations: [] } },
		async (port) => {
			const res = await runExecutorPreflight(port, makeSpec([stage()]), 'https://mcp.port.io/v1');
			assert.match(res.errors.join('\n'), /no Cursor Cloud Agents integration/);
		},
	);

	await withMockPort(
		{
			...authRoute,
			'GET /v1/integration': {
				ok: true,
				integrations: [
					{ installationId: 'cur-1', integrationType: CURSOR_INTEGRATION_TYPE, actionsProcessingEnabled: true },
					{ installationId: 'cur-2', integrationType: CURSOR_INTEGRATION_TYPE, actionsProcessingEnabled: true },
				],
			},
		},
		async (port) => {
			const ambiguous = await runExecutorPreflight(port, makeSpec([stage()]), 'https://mcp.port.io/v1');
			assert.match(ambiguous.errors.join('\n'), /several Cursor Cloud Agents integrations/);

			const wrong = await runExecutorPreflight(port, makeSpec([stage('missing')]), 'https://mcp.port.io/v1');
			assert.match(wrong.errors.join('\n'), /"missing", which is not installed/);

			const ok = await runExecutorPreflight(port, makeSpec([stage('cur-2')]), 'https://mcp.port.io/v1');
			assert.deepEqual(ok, { errors: [], warnings: [] });
		},
	);

	await withMockPort(
		{
			...authRoute,
			'GET /v1/integration': {
				ok: true,
				integrations: [
					{ installationId: 'cur-1', integrationType: CURSOR_INTEGRATION_TYPE, actionsProcessingEnabled: false },
				],
			},
		},
		async (port) => {
			const disabled = await runExecutorPreflight(port, makeSpec([stage()]), 'https://mcp.port.io/v1');
			assert.match(disabled.errors.join('\n'), /actions processing turned off/);
		},
	);
});

test('foundry preflight checks azure installation and warns when execution_identity is omitted with Port MCP', async () => {
	const stage = (extra: Record<string, unknown> = {}): StageSpec => ({
		identifier: 's',
		executor: FOUNDRY_EXECUTOR,
		executor_settings: { project_arm_id: '/subscriptions/sub/projects/p', agent_id: 'a1', ...extra },
	});

	await withMockPort(
		{
			...authRoute,
			'GET /v1/integration': {
				ok: true,
				integrations: [
					{ installationId: 'azure-1', integrationType: FOUNDRY_INTEGRATION_TYPE, actionsProcessingEnabled: true },
				],
			},
		},
		async (port) => {
			const withoutId = await runExecutorPreflight(port, makeSpec([stage()]), 'https://mcp.port.io/v1');
			assert.deepEqual(withoutId.errors, []);
			assert.equal(withoutId.warnings.length, 1);
			assert.match(withoutId.warnings[0]!, /execution_identity/);

			const mcpDisabled = await runExecutorPreflight(
				port,
				makeSpec([stage({ enable_port_mcp: false })]),
				'https://mcp.port.io/v1',
			);
			assert.deepEqual(mcpDisabled, { errors: [], warnings: [] });

			const withId = await runExecutorPreflight(
				port,
				makeSpec([stage({ execution_identity: IDENTITY })]),
				'https://mcp.port.io/v1',
			);
			assert.deepEqual(withId, { errors: [], warnings: [] });
		},
	);
});

test('factory_ai preflight checks factory-ai installation and actionsProcessingEnabled', async () => {
	const spec = makeSpec([
		{ identifier: 's', executor: FACTORY_AI_EXECUTOR, executor_settings: { environment_id: 'env_1' } },
	]);

	await withMockPort(
		{
			...authRoute,
			'GET /v1/integration': {
				ok: true,
				integrations: [
					{ installationId: 'fai-1', integrationType: FACTORY_AI_INTEGRATION_TYPE, actionsProcessingEnabled: true },
				],
			},
		},
		async (port) => {
			const res = await runExecutorPreflight(port, spec, 'https://mcp.port.io/v1');
			assert.deepEqual(res, { errors: [], warnings: [] });
		},
	);

	await withMockPort(
		{
			...authRoute,
			'GET /v1/integration': {
				ok: true,
				integrations: [
					{ installationId: 'fai-1', integrationType: FACTORY_AI_INTEGRATION_TYPE, actionsProcessingEnabled: false },
				],
			},
		},
		async (port) => {
			const res = await runExecutorPreflight(port, spec, 'https://mcp.port.io/v1');
			assert.match(res.errors.join('\n'), /actions processing turned off/);
		},
	);
});

test('install --dry-run works for Cursor line without ANTHROPIC_API_KEY', async () => {
	await withMockPort(
		{
			...authRoute,
			'GET /v1/organization': { ok: true, organization: { featureFlags: ['SOFTWARE_FACTORY'] } },
			'GET /v1/blueprints/_factory_line': { ok: true, blueprint: {} },
			'GET /v1/blueprints/_factory_stage': { ok: true, blueprint: {} },
			'GET /v1/blueprints/_factory_work_item': { ok: true, blueprint: {} },
			'GET /v1/blueprints/_factory_artifact': { ok: true, blueprint: {} },
			'GET /v1/blueprints/_factory_stage_run': { ok: true, blueprint: {} },
			'GET /v1/integration': {
				ok: true,
				integrations: [
					{ installationId: 'cursor-1', integrationType: CURSOR_INTEGRATION_TYPE, actionsProcessingEnabled: true },
				],
			},
			'GET /v1/users': { ok: true, users: [] },
		},
		async (_port, baseUrl) => {
			const env: NodeJS.ProcessEnv = {
				...process.env,
				PORT_CLIENT_ID: 'test-client',
				PORT_CLIENT_SECRET: 'test-secret',
				PORT_API_URL: baseUrl,
			};
			delete env.ANTHROPIC_API_KEY;
			delete env.PORT_REGION;

			const { stdout } = await execFile(
				process.execPath,
				['bin/factory-cli.js', 'install', 'examples/cursor-line.yaml', '--dry-run'],
				{ env },
			);
			assert.match(stdout, /line cursor_demo: create/);
			assert.match(stdout, /service account factory-cursor@serviceaccounts\.getport\.io: create/);
			assert.match(stdout, /Dry run: nothing was changed\./);
		},
	);
});
