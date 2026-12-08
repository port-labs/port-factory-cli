import { writeFile } from 'node:fs/promises';

import type Anthropic from '@anthropic-ai/sdk';
import type { BetaManagedAgentsAgent } from '@anthropic-ai/sdk/resources/beta/agents/agents';
import type { BetaEnvironment } from '@anthropic-ai/sdk/resources/beta/environments/environments';
import { stringify } from 'yaml';
import { z } from 'zod';

import { SKILLS_METADATA_KEY } from '../anthropic/agents.ts';
import type { PortClient } from '../port/client.ts';
import { sameUrl } from '../utils/url.ts';
import { CLAUDE_EXECUTOR } from '../executors/claude/stages.ts';
import { DEFAULT_MODEL } from '../spec.ts';

const LineBodySchema = z.object({
	ok: z.literal(true).optional(),
	line: z.looseObject({
		identifier: z.string(),
		title: z.string(),
		description: z.string().nullable().optional(),
		team: z.array(z.string()).optional(),
		status: z.string().optional(),
		maxRunning: z.number().optional(),
		stages: z.array(z.looseObject({ identifier: z.string(), executor: z.string() })).default([]),
	}),
});

const ClaudeSettingsSchema = z.object({
	agent_id: z.string().min(1),
	environment_id: z.string().min(1),
	installation_id: z.string().min(1).optional(),
	instructions: z.string().optional(),
	session: z.record(z.string(), z.unknown()).optional(),
});

const modelId = (model: BetaManagedAgentsAgent['model']): string =>
	typeof model.id === 'string' && model.id.length > 0 ? model.id : DEFAULT_MODEL;

/** Unique YAML map key for an Anthropic name; a second resource with the same name gets a short id suffix. */
const uniqueKey = (name: string, id: string, used: Map<string, string>): string => {
	const existing = used.get(name);
	if (!existing) {
		used.set(name, id);
		return name;
	}
	if (existing === id) {
		return name;
	}
	const key = `${name}-${id.slice(-6)}`;
	used.set(key, id);
	return key;
};

const agentSpec = (agent: BetaManagedAgentsAgent, mcpUrl: string) => {
	const portServers = agent.mcp_servers.filter((server) => sameUrl(server.url, mcpUrl));
	const hasPortMcp = portServers.length > 0;
	const portNames = new Set(portServers.map((server) => server.name));
	const mcp_servers = agent.mcp_servers.filter((server) => !portNames.has(server.name));
	const tools = agent.tools.filter(
		(tool) => !(tool.type === 'mcp_toolset' && portNames.has(tool.mcp_server_name)),
	);
	const skillsMeta = agent.metadata?.[SKILLS_METADATA_KEY];
	const skills =
		typeof skillsMeta === 'string' && skillsMeta.length > 0
			? skillsMeta.split(',').map((skill) => skill.trim()).filter(Boolean)
			: undefined;
	const config: Record<string, unknown> = {};
	if (mcp_servers.length > 0) {
		config.mcp_servers = mcp_servers;
	}
	if (tools.length > 0) {
		config.tools = tools;
	}
	if (agent.skills.length > 0) {
		config.skills = agent.skills;
	}
	if (agent.multiagent != null) {
		config.multiagent = agent.multiagent;
	}
	const metadata = { ...agent.metadata };
	delete metadata[SKILLS_METADATA_KEY];
	if (Object.keys(metadata).length > 0) {
		config.metadata = metadata;
	}

	return {
		...(agent.description ? { description: agent.description } : {}),
		model: modelId(agent.model),
		...(agent.system ? { system_prompt: agent.system } : {}),
		port_mcp: hasPortMcp,
		...(skills && skills.length > 0 ? { skills } : {}),
		...(Object.keys(config).length > 0 ? { config } : {}),
	};
};

const environmentSpec = (environment: BetaEnvironment) => ({
	...(environment.description ? { description: environment.description } : {}),
	...(environment.scope ? { scope: environment.scope } : {}),
	config: environment.config,
});

const templateStage = (
	stage: Record<string, unknown>,
	agentKeys: Map<string, string>,
	environmentKeys: Map<string, string>,
) => {
	if (stage.executor !== CLAUDE_EXECUTOR) {
		const { team, ...rest } = stage;
		return Array.isArray(team) && team.length === 0 ? rest : stage;
	}
	const settings = ClaudeSettingsSchema.parse(stage.executor_settings);
	const {
		executor_settings: _settings,
		team,
		...rest
	} = stage as Record<string, unknown> & { executor_settings?: unknown; team?: string[] };
	return {
		...rest,
		...(Array.isArray(team) && team.length > 0 ? { team } : {}),
		agent: agentKeys.get(settings.agent_id),
		environment: environmentKeys.get(settings.environment_id),
		...(settings.instructions !== undefined ? { instructions: settings.instructions } : {}),
		...(settings.session !== undefined ? { session: settings.session } : {}),
	};
};

export type TemplateResult = {
	yaml: string;
	warnings: string[];
	installationId: string | undefined;
	agentCount: number;
	environmentCount: number;
};

/** Reads a live line from Port and its Claude agents/environments from Anthropic into install YAML. */
export const templateLine = async (
	port: PortClient,
	anthropic: Anthropic,
	lineIdentifier: string,
	mcpUrl: string,
): Promise<TemplateResult> => {
	const warnings: string[] = [];
	const { body } = await port.request('GET', `/v1/factory/lines/${encodeURIComponent(lineIdentifier)}`);
	const parsed = LineBodySchema.safeParse(body);
	if (!parsed.success) {
		throw new Error(`Port returned an unexpected line body for "${lineIdentifier}"`);
	}
	const line = parsed.data.line;

	const agentIds = new Set<string>();
	const environmentIds = new Set<string>();
	const installationIds = new Set<string>();
	for (const stage of line.stages) {
		if (stage.executor !== CLAUDE_EXECUTOR) {
			continue;
		}
		const settings = ClaudeSettingsSchema.safeParse(stage.executor_settings);
		if (!settings.success) {
			warnings.push(`Stage "${stage.identifier}": Claude settings are incomplete; skipped agent/environment export`);
			continue;
		}
		agentIds.add(settings.data.agent_id);
		environmentIds.add(settings.data.environment_id);
		if (settings.data.installation_id) {
			installationIds.add(settings.data.installation_id);
		}
		const session = settings.data.session;
		if (session && Array.isArray(session.vault_ids) && session.vault_ids.length > 0) {
			warnings.push(
				`Stage "${stage.identifier}": session.vault_ids ${JSON.stringify(session.vault_ids)} are referenced as-is. ` +
					`Install does not create Anthropic vaults; create them first and keep these ids, or edit the file.`,
			);
		}
	}

	const agentsById = new Map<string, BetaManagedAgentsAgent>();
	for (const id of agentIds) {
		agentsById.set(id, await anthropic.beta.agents.retrieve(id));
	}
	const environmentsById = new Map<string, BetaEnvironment>();
	for (const id of environmentIds) {
		environmentsById.set(id, await anthropic.beta.environments.retrieve(id));
	}

	const usedAgentNames = new Map<string, string>();
	const usedEnvironmentNames = new Map<string, string>();
	const agentKeys = new Map<string, string>();
	const environmentKeys = new Map<string, string>();
	const agents: Record<string, unknown> = {};
	const environments: Record<string, unknown> = {};

	for (const [id, agent] of agentsById) {
		const key = uniqueKey(agent.name, id, usedAgentNames);
		if (key !== agent.name) {
			warnings.push(`Agent "${agent.name}" (${id}) shares a name with another agent; exported as "${key}"`);
		}
		agentKeys.set(id, key);
		agents[key] = agentSpec(agent, mcpUrl);
	}
	for (const [id, environment] of environmentsById) {
		const key = uniqueKey(environment.name, id, usedEnvironmentNames);
		if (key !== environment.name) {
			warnings.push(
				`Environment "${environment.name}" (${id}) shares a name with another environment; exported as "${key}"`,
			);
		}
		environmentKeys.set(id, key);
		environments[key] = environmentSpec(environment);
	}

	const models = [...agentsById.values()].map((agent) => modelId(agent.model));
	const defaultModel = models.sort((a, b) => models.filter((m) => m === b).length - models.filter((m) => m === a).length)[0] ?? DEFAULT_MODEL;
	const envNames = [...environmentKeys.values()];
	const defaultEnvironment =
		envNames.sort((a, b) => envNames.filter((n) => n === b).length - envNames.filter((n) => n === a).length)[0];

	const installationId = [...installationIds][0];
	if (installationIds.size > 1) {
		warnings.push(
			`Line uses several Claude installation ids (${[...installationIds].join(', ')}); ` +
				`the file keeps "${installationId}". Override with --installation-id on install if needed.`,
		);
	}

	const doc: Record<string, unknown> = {
		...(installationId ? { integration: { installation_id: installationId } } : {}),
		defaults: {
			model: defaultModel,
			...(defaultEnvironment ? { environment: defaultEnvironment } : {}),
		},
		environments,
		agents,
		line: {
			identifier: line.identifier,
			title: line.title,
			...(line.description ? { description: line.description } : {}),
			...(line.team && line.team.length > 0 ? { team: line.team } : {}),
			...(line.status === 'active' || line.status === 'paused' ? { status: line.status } : {}),
			...(typeof line.maxRunning === 'number' ? { max_running: line.maxRunning } : {}),
			stages: line.stages.map((stage) =>
				templateStage(stage as Record<string, unknown>, agentKeys, environmentKeys),
			),
		},
	};

	const header = [
		`# Templated from Port line "${line.identifier}".`,
		`# session.vault_ids (if any) reference existing Anthropic vaults and are not created by install.`,
		`# Run: npx factory-cli install <this-file> --dry-run`,
		'',
	].join('\n');

	return {
		yaml: `${header}${stringify(doc, { lineWidth: 100, defaultStringType: 'PLAIN', defaultKeyType: 'PLAIN' })}`,
		warnings,
		installationId,
		agentCount: agentKeys.size,
		environmentCount: environmentKeys.size,
	};
};

export const writeTemplate = async (path: string, contents: string) => {
	await writeFile(path, contents, 'utf8');
};
