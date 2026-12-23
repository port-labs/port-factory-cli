import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { isSharedOnly, loadSpec } from './spec.ts';

const load = async (yaml: string) => {
	const dir = await mkdtemp(join(tmpdir(), 'factory-cli-github-'));
	try {
		const file = join(dir, 'file.yml');
		await writeFile(file, yaml);
		return await loadSpec(file);
	} finally {
		await rm(dir, { recursive: true });
	}
};

const SHARED = `
github:
  token_secret: __GITHUB_OCEAN_X_Y_ACCESS_TOKEN
  mcp:
    identifier: github_factory
    allowed_tools: [create_pull_request]
`;

test('a file without a line can define the GitHub MCP server alone', async () => {
	const spec = await load(SHARED);
	assert.equal(isSharedOnly(spec), true);
});

test('a line can use a shared server with existing: true', async () => {
	const spec = await load(`
github:
  token_secret: __GITHUB_OCEAN_X_Y_ACCESS_TOKEN
  mcp:
    identifier: github_factory
    existing: true
line:
  identifier: x
  title: x
`);
	assert.deepEqual(spec.github?.mcp, { identifier: 'github_factory', existing: true });
});

test('existing: true cannot also define the server', async () => {
	await assert.rejects(
		load(`
github:
  token_secret: __GITHUB_OCEAN_X_Y_ACCESS_TOKEN
  mcp:
    identifier: github_factory
    existing: true
    allowed_tools: [create_pull_request]
line:
  identifier: x
  title: x
`),
		/Invalid factory file/,
	);
});

test('existing: true needs a line', async () => {
	await assert.rejects(
		load(`
github:
  token_secret: __GITHUB_OCEAN_X_Y_ACCESS_TOKEN
  mcp:
    identifier: github_factory
    existing: true
workflows:
  w:
    title: w
`),
		/github\.mcp\.existing only works in a file with a line/,
	);
});

test('a file without a line and without anything to install is refused', async () => {
	await assert.rejects(
		load(`
github:
  token_secret: __GITHUB_OCEAN_X_Y_ACCESS_TOKEN
  mcp: false
`),
		/Set line, or define workflows, blueprints, permissions and\/or a github\.mcp server/,
	);
});
