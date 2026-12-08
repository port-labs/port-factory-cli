import { z } from 'zod';

import type { AnthropicPlan } from '../anthropic/agents.ts';
import { claudeLineAgentIds } from '../executors/claude/line.ts';
import { buildLineStage } from '../executors/registry.ts';
import type { PortClient } from '../port/client.ts';
import type { FactorySpec, IdLookup } from '../spec.ts';

/**
 * The Claude stage setting that names the org secret mounted repos (`session.resources`) clone and push with. The
 * factory's system workflow reads that secret on every try and passes it to trigger_agent as `gitAccessToken`, so a
 * rotating token is always fresh. It's a secret name, not a template; only admins can set it.
 */
export const GIT_ACCESS_TOKEN_SETTING = 'git_access_token';

export type LinePayload = Record<string, unknown> & { identifier: string; stages: Record<string, unknown>[] };

export const buildLine = (spec: FactorySpec, ids: IdLookup, installationId: string): LinePayload => {
	if (!spec.line) {
		throw new Error('buildLine requires line');
	}
	return {
		...spec.line,
		stages: spec.line.stages.map((stage) => buildLineStage(stage, spec, ids, installationId)),
	};
};

/** Ids that exist before anything is written; new resources show as placeholders. */
export const knownIdsFromAnthropic = (plan: AnthropicPlan): IdLookup => ({
	agents: new Map(plan.agents.flatMap((agent) => (agent.id ? [[agent.name, agent.id] as const] : []))),
	environments: new Map(
		plan.environments.flatMap((environment) => (environment.id ? [[environment.name, environment.id] as const] : [])),
	),
});

/** Agent ids the line's Claude stages point at. */
export const lineAgentIds = (line: LinePayload): string[] => claudeLineAgentIds(line.stages);

/** custom_workflow stages need their workflow to exist already, unless the file creates it. */
export const missingWorkflows = async (port: PortClient, spec: FactorySpec): Promise<string[]> => {
	const warnings: string[] = [];
	for (const stage of spec.line?.stages ?? []) {
		const workflow = stage.executor === 'custom_workflow' ? stage.executor_settings?.workflow : undefined;
		if (typeof workflow !== 'string' || workflow in spec.workflows) {
			continue;
		}
		const { status } = await port.request('GET', `/v1/workflows/${encodeURIComponent(workflow)}`, { allow: [404] });
		if (status === 404) {
			warnings.push(`Stage "${stage.identifier}" runs workflow "${workflow}", which doesn't exist in the org`);
		}
	}
	return warnings;
};

const ExistingLineSchema = z.object({
	line: z.looseObject({ stages: z.array(z.looseObject({ identifier: z.string() })).default([]) }),
});

/** Creates the line, or updates it when it exists. An update never removes stages. */
export const upsertLine = async (port: PortClient, line: LinePayload): Promise<'created' | 'updated'> => {
	const created = await port.request('POST', '/v1/factory/lines', { body: line, allow: [409] });
	if (created.status !== 409) {
		return 'created';
	}

	const path = `/v1/factory/lines/${encodeURIComponent(line.identifier)}`;
	// Only for the warning below; a line saved under an older schema can fail to read back (422), and the PUT replaces it.
	const existing = ExistingLineSchema.safeParse((await port.request('GET', path, { allow: [422] })).body);
	if (existing.success) {
		const wanted = new Set(line.stages.map((stage) => stage.identifier));
		const extra = existing.data.line.stages.filter((stage) => !wanted.has(stage.identifier));
		if (extra.length > 0) {
			console.warn(
				`  warning: stages ${extra.map((stage) => stage.identifier).join(', ')} exist in Port but not in the file. ` +
					`An update doesn't remove them; use DELETE ${path}/stages/<stage> if they should go.`,
			);
		}
	}

	const { identifier: _identifier, ...change } = line;
	await port.request('PUT', path, { body: change });
	return 'updated';
};