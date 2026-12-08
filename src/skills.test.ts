import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { PortClient, PortResponse } from './port/client.ts';
import { loadSkill, planSkills, skillChanges } from './steps/skills.ts';

const SKILL_MD = `---
name: rolling-wave
description: "Plan an initiative as a rolling wave"
argument-hint: "[project]"
metadata:
  owner: planning
---

# Rolling wave

Keep the wave.
`;

/** A git repo with one skill folder, whose listed files are committed and the rest left untracked. */
const repoWithSkill = async (tracked: Record<string, string>, untracked: Record<string, string> = {}) => {
	const root = await mkdtemp(join(tmpdir(), 'skills-test-'));
	const folder = join(root, 'skills', 'rolling-wave');
	for (const [path, content] of Object.entries({ ...tracked, ...untracked })) {
		await mkdir(join(folder, path, '..'), { recursive: true });
		await writeFile(join(folder, path), content);
	}
	execFileSync('git', ['init', '-q', root]);
	for (const path of Object.keys(tracked)) {
		execFileSync('git', ['-C', root, 'add', join('skills', 'rolling-wave', path)]);
	}
	return { root, folder };
};

test('a skill folder becomes its _ai_skill entity', async () => {
	const { root, folder } = await repoWithSkill(
		{ 'SKILL.md': SKILL_MD, 'PORT.md': 'port', 'refs/format.md': 'format' },
		{ 'notes.txt': 'stray', '.DS_Store': 'x' },
	);
	try {
		const skill = loadSkill(folder);
		assert.deepEqual(skill.skipped, ['argument-hint']);
		assert.deepEqual(skill.entity, {
			identifier: 'rolling-wave',
			title: 'rolling-wave',
			properties: {
				name: 'rolling-wave',
				description: 'Plan an initiative as a rolling wave',
				metadata: { owner: 'planning' },
				instructions: '# Rolling wave\n\nKeep the wave.\n',
				files: [
					{ path: 'PORT.md', content: 'port' },
					{ path: 'refs/format.md', content: 'format' },
				],
				expose_through_port_mcp: true,
				expose_through_port_ai: false,
			},
			relations: {},
		});
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test('an invalid skill folder throws before anything is published', async () => {
	const untrackedSkill = await repoWithSkill({}, { 'SKILL.md': SKILL_MD });
	const otherName = await repoWithSkill({ 'SKILL.md': SKILL_MD.replace('name: rolling-wave', 'name: other') });
	const noDescription = await repoWithSkill({ 'SKILL.md': SKILL_MD.replace(/^description:.*$/m, 'description: ""') });
	const blockList = await repoWithSkill({ 'SKILL.md': SKILL_MD.replace(/^description:.*$/m, 'description: [a, b]') });
	try {
		assert.throws(() => loadSkill(untrackedSkill.folder), /no SKILL\.md tracked by git/);
		assert.throws(() => loadSkill(otherName.folder), /differs from its folder's name/);
		assert.throws(() => loadSkill(noDescription.folder), /description must be 1 to 1024 characters/);
		assert.throws(() => loadSkill(blockList.folder), /"description" has the wrong shape/);
	} finally {
		for (const { root } of [untrackedSkill, otherName, noDescription, blockList]) {
			await rm(root, { recursive: true, force: true });
		}
	}
});

test('a skill folder outside a git repository throws a clean user-facing error', async () => {
	const root = await mkdtemp(join(tmpdir(), 'skills-non-git-'));
	const folder = join(root, 'rolling-wave');
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, 'SKILL.md'), SKILL_MD);
	try {
		assert.throws(
			() => loadSkill(folder),
			(error: unknown) => {
				assert.ok(error instanceof Error);
				assert.match(error.message, /not inside a git repository/);
				assert.doesNotMatch(error.message, /git -C|ls-files|fatal:/);
				return true;
			},
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test('changes name each differing field and file, and nothing for an identical entity', async () => {
	const { root, folder } = await repoWithSkill({ 'SKILL.md': SKILL_MD, 'PORT.md': 'port' });
	try {
		const { entity } = loadSkill(folder);
		assert.deepEqual(skillChanges(structuredClone(entity), entity), []);
		const live = structuredClone(entity);
		live.properties.description = 'old';
		live.properties.files = [{ path: 'PORT.md', content: 'old' }, { path: 'GONE.md', content: 'gone' }];
		live.properties.created_by = 'someone';
		assert.deepEqual(skillChanges(live, entity), ['description', 'files/GONE.md', 'files/PORT.md']);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

const fakePort = (responses: Record<string, PortResponse>): PortClient =>
	({
		request: async (_method: string, path: string) => responses[path] ?? { status: 404, body: undefined },
	}) as unknown as PortClient;

test('the plan creates a missing skill, updates a changed one, and leaves an identical one', async () => {
	const { root, folder } = await repoWithSkill({ 'SKILL.md': SKILL_MD });
	try {
		const skill = loadSkill(folder);
		const entityPath = '/v1/blueprints/_ai_skill/entities/rolling-wave';
		const blueprint = { '/v1/blueprints/_ai_skill': { status: 200, body: {} } };
		const changedEntity = { ...structuredClone(skill.entity), title: 'Rolling Wave' };

		const [created] = await planSkills(fakePort(blueprint), [skill]);
		const [updated] = await planSkills(
			fakePort({ ...blueprint, [entityPath]: { status: 200, body: { entity: changedEntity } } }),
			[skill],
		);
		const [unchanged] = await planSkills(
			fakePort({ ...blueprint, [entityPath]: { status: 200, body: { entity: skill.entity } } }),
			[skill],
		);
		assert.equal(created.action, 'create');
		assert.deepEqual([updated.action, updated.changed], ['update', ['title']]);
		assert.equal(unchanged.action, 'unchanged');
		await assert.rejects(planSkills(fakePort({}), [skill]), /_ai_skill blueprint doesn't exist/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
