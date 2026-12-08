import type { PortClient } from '../port/client.ts';
import type { FactorySpec } from '../spec.ts';

const SKILL_BLUEPRINT = '_ai_skill';

export type SkillCheck = { errors: string[]; warnings: string[] };

/** Errors for agent skills that aren't `_ai_skill` entities; only a warning when the org has no such blueprint. */
export const checkSkills = async (port: PortClient, spec: FactorySpec): Promise<SkillCheck> => {
	const agentsBySkill = new Map<string, string[]>();
	for (const [name, agent] of Object.entries(spec.agents)) {
		for (const skill of agent.skills ?? []) {
			agentsBySkill.set(skill, [...(agentsBySkill.get(skill) ?? []), name]);
		}
	}
	if (agentsBySkill.size === 0) {
		return { errors: [], warnings: [] };
	}

	const blueprint = await port.request('GET', `/v1/blueprints/${SKILL_BLUEPRINT}`, { allow: [404] });
	if (blueprint.status === 404) {
		return {
			errors: [],
			warnings: [`The ${SKILL_BLUEPRINT} blueprint doesn't exist in the org, so agent skills weren't checked`],
		};
	}

	const errors: string[] = [];
	for (const [skill, agents] of agentsBySkill) {
		const path = `/v1/blueprints/${SKILL_BLUEPRINT}/entities/${encodeURIComponent(skill)}`;
		if ((await port.request('GET', path, { allow: [404] })).status === 404) {
			errors.push(`Skill "${skill}" (agent ${agents.join(', ')}) doesn't exist in ${SKILL_BLUEPRINT}`);
		}
	}
	return { errors, warnings: [] };
};
