import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { parse as parseYaml } from 'yaml';

import type { PortClient } from '../port/client.ts';

const SKILL_BLUEPRINT = '_ai_skill';
const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const COMPATIBILITY_MAX = 500;
/** Only keys _ai_skill has a property for, since Claude Code-only keys like argument-hint have nowhere to go. */
const FRONTMATTER_PROPERTIES: Record<string, string> = {
	name: 'name',
	description: 'description',
	license: 'license',
	compatibility: 'compatibility',
	'allowed-tools': 'allowed_tools',
	metadata: 'metadata',
};
/** Only what install-skills writes is compared, so fields Port fills in never show up as drift. */
const OWNED_PROPERTIES = [
	...Object.values(FRONTMATTER_PROPERTIES),
	'instructions',
	'files',
	'expose_through_port_mcp',
	'expose_through_port_ai',
];

export type SkillEntity = {
	identifier: string;
	title: string;
	properties: Record<string, unknown> & { files: { path: string; content: string }[] };
	relations: Record<string, never>;
};
export type Skill = { folder: string; entity: SkillEntity; skipped: string[] };
export type SkillPlan = Skill & { action: 'create' | 'update' | 'unchanged'; changed: string[] };

/** Tracked files only, so a local run publishes what CI publishes from the commit, never a stray file. */
const trackedFiles = (folderPath: string, folder: string): string[] => {
	const result = spawnSync('git', ['-C', folder, 'ls-files', '-z', '--', '.'], { encoding: 'utf8' });
	if (result.error) {
		throw new Error(`${folderPath}: failed to list git-tracked files: ${result.error.message}`);
	}
	if (result.status !== 0) {
		const stderr = result.stderr ?? '';
		if (/not a git repository/i.test(stderr)) {
			throw new Error(
				`${folderPath}: not inside a git repository (install-skills publishes git-tracked files only)`,
			);
		}
		const detail = stderr.trim() || `git exited with status ${String(result.status)}`;
		throw new Error(`${folderPath}: failed to list git-tracked files: ${detail}`);
	}
	return (result.stdout ?? '')
		.split('\0')
		.filter((path) => path !== '' && existsSync(join(folder, path)))
		.sort();
};

const parseSkillMd = (path: string): { frontmatter: Record<string, unknown>; body: string } => {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(readFileSync(path, 'utf8'));
	if (!match) {
		throw new Error(`${path}: no frontmatter between --- lines`);
	}
	let frontmatter: unknown;
	try {
		frontmatter = parseYaml(match[1]);
	} catch (error) {
		throw new Error(`${path}: can't read the frontmatter: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof frontmatter !== 'object' || frontmatter === null || Array.isArray(frontmatter)) {
		throw new Error(`${path}: the frontmatter must be a map of keys`);
	}
	return { frontmatter: frontmatter as Record<string, unknown>, body: match[2].replace(/^\r?\n/, '') };
};

/** Reads a skill folder (SKILL.md and the files beside it) into its `_ai_skill` entity, or throws on an invalid one. */
export const loadSkill = (folderPath: string): Skill => {
	const folder = resolve(folderPath);
	const skillMd = join(folder, 'SKILL.md');
	const tracked = existsSync(folder) ? trackedFiles(folderPath, folder) : [];
	if (!tracked.includes('SKILL.md')) {
		throw new Error(`${folderPath}: no SKILL.md tracked by git (git add it)`);
	}
	const { frontmatter, body } = parseSkillMd(skillMd);
	const properties: Record<string, unknown> = {};
	const skipped: string[] = [];
	for (const [key, value] of Object.entries(frontmatter)) {
		const property = FRONTMATTER_PROPERTIES[key];
		if (property === undefined) {
			skipped.push(key);
			continue;
		}
		const shapeOk = property === 'metadata' ? typeof value === 'object' && value !== null : typeof value === 'string';
		if (!shapeOk) {
			throw new Error(`${skillMd}: "${key}" has the wrong shape`);
		}
		properties[property] = value;
	}
	const name = typeof properties.name === 'string' ? properties.name : '';
	if (!NAME_PATTERN.test(name) || name.length > NAME_MAX) {
		throw new Error(`${skillMd}: name "${name}" must match ${NAME_PATTERN} and be up to ${NAME_MAX} characters`);
	}
	if (name !== basename(folder)) {
		throw new Error(`${skillMd}: name "${name}" differs from its folder's name "${basename(folder)}"`);
	}
	const description = typeof properties.description === 'string' ? properties.description : '';
	if (description.length === 0 || description.length > DESCRIPTION_MAX) {
		throw new Error(`${skillMd}: description must be 1 to ${DESCRIPTION_MAX} characters`);
	}
	if (typeof properties.compatibility === 'string' && properties.compatibility.length > COMPATIBILITY_MAX) {
		throw new Error(`${skillMd}: compatibility must be up to ${COMPATIBILITY_MAX} characters`);
	}
	const files = tracked
		.filter((path) => path !== 'SKILL.md')
		.map((path) => ({ path, content: readFileSync(join(folder, path), 'utf8') }));
	return {
		folder: folderPath,
		skipped,
		entity: {
			identifier: name,
			title: name,
			properties: {
				...properties,
				instructions: body,
				files,
				expose_through_port_mcp: true,
				expose_through_port_ai: false,
			},
			relations: {},
		},
	};
};

/** Files are compared per path, so a dry run names the file that would change. */
export const skillChanges = (live: Record<string, unknown>, wanted: SkillEntity): string[] => {
	const changed: string[] = [];
	const liveProps = (live.properties ?? {}) as Record<string, unknown>;
	for (const key of OWNED_PROPERTIES) {
		if (key === 'files') {
			const liveFiles = Array.isArray(liveProps.files) ? (liveProps.files as { path: string; content: string }[]) : [];
			const before = new Map(liveFiles.map((file) => [file.path, file.content]));
			const after = new Map(wanted.properties.files.map((file) => [file.path, file.content]));
			for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
				if (before.get(path) !== after.get(path)) {
					changed.push(`files/${path}`);
				}
			}
			continue;
		}
		if (JSON.stringify(liveProps[key] ?? null) !== JSON.stringify(wanted.properties[key] ?? null)) {
			changed.push(key);
		}
	}
	if ((live.title ?? '') !== wanted.title) {
		changed.push('title');
	}
	return changed;
};

/** Reads only: whether each skill is created, updated (and what differs), or unchanged. */
export const planSkills = async (port: PortClient, skills: Skill[]): Promise<SkillPlan[]> => {
	const blueprint = await port.request('GET', `/v1/blueprints/${SKILL_BLUEPRINT}`, { allow: [404] });
	if (blueprint.status === 404) {
		throw new Error(`The ${SKILL_BLUEPRINT} blueprint doesn't exist in the org, so skills can't be published`);
	}
	const plans: SkillPlan[] = [];
	for (const skill of skills) {
		const path = `/v1/blueprints/${SKILL_BLUEPRINT}/entities/${encodeURIComponent(skill.entity.identifier)}`;
		const response = await port.request('GET', path, { allow: [404] });
		if (response.status === 404) {
			plans.push({ ...skill, action: 'create', changed: [] });
			continue;
		}
		const live = ((response.body as { entity?: Record<string, unknown> } | undefined)?.entity ?? {}) as Record<
			string,
			unknown
		>;
		const changed = skillChanges(live, skill.entity);
		plans.push({ ...skill, action: changed.length === 0 ? 'unchanged' : 'update', changed });
	}
	return plans;
};

/** merge=false, so a property removed from a folder is removed in Port too; nothing is ever deleted. */
export const applySkills = async (port: PortClient, plans: SkillPlan[]): Promise<number> => {
	let written = 0;
	for (const plan of plans) {
		if (plan.action === 'unchanged') {
			continue;
		}
		await port.request('POST', `/v1/blueprints/${SKILL_BLUEPRINT}/entities?upsert=true&merge=false`, {
			body: plan.entity,
		});
		console.log(`  ${plan.action === 'create' ? 'created' : 'updated'} skill ${plan.entity.identifier}`);
		written += 1;
	}
	return written;
};
