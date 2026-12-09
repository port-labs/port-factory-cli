import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { PortClient } from '../port/client.ts';
import { type FactorySpec, type Intake, loadSpec } from '../spec.ts';
import { applyIntake, buildGithubResource, buildJiraResource, planIntake } from './intake.ts';

const makeSpec = (intake: Intake[], lineIdentifier = 'bug'): FactorySpec => ({
	integration: {},
	defaults: { model: 'claude-sonnet-5-5' },
	environments: {},
	agents: {},
	workflows: {},
	blueprints: {},
	intake,
	permissions: {},
	service_accounts: {},
	line: {
		identifier: lineIdentifier,
		title: 'Bugs',
		stages: [],
	},
});

const withMockPort = async <T>(
	integrations: Record<string, unknown>[],
	run: (port: PortClient, patches: { path: string; body: unknown }[]) => Promise<T>,
): Promise<T> => {
	const patches: { path: string; body: unknown }[] = [];
	const server = http.createServer(async (req, res) => {
		const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
		if (req.method === 'POST' && path === '/v1/auth/access_token') {
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ ok: true, accessToken: 'test-token', expiresIn: 3600 }));
			return;
		}
		if (req.method === 'GET' && path === '/v1/integration') {
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ ok: true, integrations }));
			return;
		}
		if (req.method === 'PATCH' && path.startsWith('/v1/integration/')) {
			const chunks: Buffer[] = [];
			for await (const chunk of req) {
				chunks.push(Buffer.from(chunk));
			}
			patches.push({ path, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ ok: true }));
			return;
		}
		res.writeHead(404, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ ok: false }));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	assert.ok(address && typeof address === 'object');
	const baseUrl = `http://127.0.0.1:${address.port}`;
	try {
		return await run(new PortClient(baseUrl, 'client-id', 'client-secret'), patches);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
};

test('buildGithubResource maps GitHub Ocean issues, excludes PRs, and forwards optional selectors', () => {
	const minimal = buildGithubResource({ type: 'github', query: 'true' }, 'bug');
	assert.deepEqual(minimal, {
		kind: 'issue',
		selector: { query: '.pull_request == null' },
		enableDelete: false,
		port: {
			entity: {
				mappings: {
					identifier: '"github-" + .__organization + "-" + .__repository + "-" + (.number | tostring)',
					title: '.title',
					blueprint: '"_factory_work_item"',
					properties: {
						description: '(.body // "")',
						source_system: '"github"',
						source_id: '.__organization + "/" + .__repository + "#" + (.number | tostring)',
						source_url: '.html_url',
					},
					relations: {
						factory_line: '"bug"',
					},
				},
			},
		},
	});

	const filtered = buildGithubResource(
		{
			type: 'github',
			query: '.__repository == "api"',
			state: 'open',
			labels: ['bug', 'triage'],
			repo_search: 'repo:my-org/api',
			title: '"[GH] " + .title',
			description: '.body',
			source_url: '.html_url',
		},
		'bug',
	);
	assert.deepEqual(filtered.selector, {
		query: '(.pull_request == null) and (.__repository == "api")',
		state: 'open',
		labels: ['bug', 'triage'],
		repoSearch: { query: 'repo:my-org/api' },
	});
});

test('buildJiraResource keeps Jira issue mapping intact', () => {
	const resource = buildJiraResource(
		{ type: 'jira', query: '.fields.issuetype.name == "Bug"', jql: 'project = BUG' },
		'bug',
	);
	assert.equal(resource.kind, 'issue');
	assert.equal(resource.enableDelete, false);
	assert.deepEqual(resource.selector, { query: '.fields.issuetype.name == "Bug"', jql: 'project = BUG' });
});

test('loadSpec allows default jira + default github intake together and rejects duplicates per type', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'intake-spec-'));
	try {
		const validPath = join(dir, 'both.yaml');
		await writeFile(
			validPath,
			`intake:
  - type: jira
    query: .fields.issuetype.name == "Bug"
  - type: github
    labels: [bug]
line:
  identifier: bug
  title: Bugs
  stages: []
`,
		);
		const spec = await loadSpec(validPath);
		assert.equal(spec.intake.length, 2);
		assert.equal(spec.intake[1]?.type, 'github');
		assert.equal(spec.intake[1]?.query, 'true');

		const dupPath = join(dir, 'dup.yaml');
		await writeFile(
			dupPath,
			`intake:
  - type: github
    labels: [bug]
  - type: github
    labels: [incident]
line:
  identifier: bug
  title: Bugs
  stages: []
`,
		);
		await assert.rejects(() => loadSpec(dupPath), /each integration can appear once per line/);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test('planIntake and applyIntake add and update GitHub Ocean issue resources while preserving others', async () => {
	const otherLineResource = buildGithubResource({ type: 'github', query: 'true' }, 'other_line');
	const repoResource = { kind: 'repository', selector: { query: 'true' }, port: { entity: { mappings: {} } } };

	await withMockPort(
		[
			{ installationId: 'legacy-gh', integrationType: 'github', config: { resources: [] } },
			{
				installationId: 'gh-ocean-1',
				integrationType: 'github-ocean',
				config: { resources: [repoResource, otherLineResource] },
			},
		],
		async (port, patches) => {
			const spec = makeSpec([{ type: 'github', query: 'true', labels: ['bug'] }]);
			const planned = await planIntake(port, spec);
			assert.deepEqual(planned.warnings, []);
			assert.equal(planned.plans.length, 1);
			assert.equal(planned.plans[0]?.type, 'github');
			assert.equal(planned.plans[0]?.label, 'GitHub');
			assert.equal(planned.plans[0]?.installationId, 'gh-ocean-1');
			assert.equal(planned.plans[0]?.action, 'add');

			await applyIntake(port, planned.plans, 'bug');
			assert.equal(patches.length, 1);
			assert.equal(patches[0]?.path, '/v1/integration/gh-ocean-1');
			const body = patches[0]?.body as { config: { resources: unknown[] } };
			assert.equal(body.config.resources.length, 3);
			assert.deepEqual(body.config.resources[0], repoResource);
			assert.deepEqual(body.config.resources[1], otherLineResource);
		},
	);

	const existingBugResource = buildGithubResource({ type: 'github', query: 'true' }, 'bug');
	await withMockPort(
		[
			{
				installationId: 'gh-ocean-1',
				integrationType: 'github-ocean',
				config: { resources: [repoResource, existingBugResource, otherLineResource] },
			},
		],
		async (port, patches) => {
			const spec = makeSpec([{ type: 'github', query: 'true', labels: ['bug', 'p1'] }]);
			const planned = await planIntake(port, spec);
			assert.equal(planned.plans[0]?.action, 'update');

			await applyIntake(port, planned.plans, 'bug');
			const body = patches[0]?.body as { config: { resources: Record<string, unknown>[] } };
			assert.equal(body.config.resources.length, 3);
			assert.deepEqual((body.config.resources[1] as { selector: unknown }).selector, {
				query: '.pull_request == null',
				labels: ['bug', 'p1'],
			});
			assert.deepEqual(body.config.resources[2], otherLineResource);
		},
	);
});

test('planIntake errors when GitHub Ocean integration is missing or ambiguous and warns on dynamic jq line', async () => {
	await withMockPort([], async (port) => {
		await assert.rejects(
			() => planIntake(port, makeSpec([{ type: 'github', query: 'true' }])),
			/no GitHub integration/,
		);
	});

	await withMockPort(
		[
			{ installationId: 'gh-1', integrationType: 'github-ocean', config: { resources: [] } },
			{ installationId: 'gh-2', integrationType: 'github-ocean', config: { resources: [] } },
		],
		async (port) => {
			await assert.rejects(
				() => planIntake(port, makeSpec([{ type: 'github', query: 'true' }])),
				/several GitHub integrations \(gh-1, gh-2\)/,
			);
			await assert.rejects(
				() => planIntake(port, makeSpec([{ type: 'github', installation_id: 'nope', query: 'true' }])),
				/no GitHub integration "nope"/,
			);
		},
	);

	await withMockPort(
		[
			{
				installationId: 'gh-1',
				integrationType: 'github-ocean',
				config: {
					resources: [
						{
							kind: 'issue',
							port: {
								entity: {
									mappings: {
										blueprint: '"_factory_work_item"',
										relations: { factory_line: '.labels[0].name' },
									},
								},
							},
						},
					],
				},
			},
		],
		async (port) => {
			const planned = await planIntake(port, makeSpec([{ type: 'github', query: 'true' }]));
			assert.equal(planned.warnings.length, 1);
			assert.match(planned.warnings[0]!, /GitHub integration gh-1 has a work item resource that picks the line with jq/);
		},
	);
});
