import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { EXECUTOR_HANDLERS, activeManagedExecutors, executorPlan } from './executors.ts';
import { DEVIN_EXECUTOR_HANDLER } from './executors/devin/handler.ts';
import { resolveInstallationId } from './stageSettings.ts';
import type { StageSpec } from './spec.ts';

const execFile = promisify(execFileCb);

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

test('validate-devin-port-mcp does not require ANTHROPIC_API_KEY for Claude-only specs', async () => {
	const env = { ...process.env };
	delete env.ANTHROPIC_API_KEY;
	delete env.PORT_CLIENT_ID;
	delete env.PORT_CLIENT_SECRET;

	const { stdout } = await execFile(
		process.execPath,
		['bin/factory-cli.js', 'validate-devin-port-mcp', 'examples/bug-line.yaml'],
		{ env },
	);
	assert.match(stdout, /Port MCP preflight is not required for this file/);
});

test('validate-devin-port-mcp does not require ANTHROPIC_API_KEY for mixed Claude and Devin specs', async () => {
	const routes: Record<string, unknown> = {
		'POST /v1/auth/access_token': { ok: true, accessToken: 'test-token', expiresIn: 3600 },
		'GET /v1/integration': { ok: true, integrations: [] },
		'GET /v3/organizations/org_test/mcp-servers': {
			items: [{ url: 'https://mcp.port.io/v1', headers: { Authorization: 'Bearer ${MCP_PORT_TOKEN}' } }],
		},
	};
	const server = http.createServer((req, res) => {
		const body = routes[`${req.method} ${new URL(req.url ?? '/', 'http://127.0.0.1').pathname}`];
		res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
		res.end(JSON.stringify(body ?? { ok: false }));
	});

	let dir: string | undefined;
	try {
		dir = await mkdtemp(join(tmpdir(), 'mixed-spec-'));
		const specPath = join(dir, 'mixed.yaml');
		await writeFile(
			specPath,
			`line:
  identifier: mixed_demo
  title: Mixed Demo
  stages:
    - { identifier: plan, executor: claude_managed_agent, agent: claude-agent, environment: factory }
    - identifier: implement
      executor: devin_managed_agent
      executor_settings:
        execution_identity: { type: service_account, identifier: bot@serviceaccounts.getport.io }
`,
		);

		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const address = server.address();
		assert.ok(address && typeof address === 'object');
		const baseUrl = `http://127.0.0.1:${address.port}`;
		const env: NodeJS.ProcessEnv = {
			...process.env,
			PORT_CLIENT_ID: 'test-client',
			PORT_CLIENT_SECRET: 'test-secret',
			PORT_API_URL: baseUrl,
			PORT_MCP_URL: 'https://mcp.port.io/v1',
			DEVIN_API_KEY: 'cog_test',
			DEVIN_ORG_ID: 'org_test',
			DEVIN_API_HOST: baseUrl,
		};
		delete env.ANTHROPIC_API_KEY;
		delete env.PORT_REGION;

		const { stdout } = await execFile(
			process.execPath,
			['bin/factory-cli.js', 'validate-devin-port-mcp', specPath],
			{ env },
		);
		assert.match(stdout, /Devin organization MCP setup matches Port MCP/);
	} finally {
		if (server.listening) {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
		if (dir !== undefined) {
			await rm(dir, { recursive: true, force: true });
		}
	}
});