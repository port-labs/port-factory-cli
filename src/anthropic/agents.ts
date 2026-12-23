import Anthropic from '@anthropic-ai/sdk';
import type { AgentCreateParams } from '@anthropic-ai/sdk/resources/beta/agents/agents';
import type { EnvironmentCreateParams } from '@anthropic-ai/sdk/resources/beta/environments/environments';
import { z } from 'zod';

import { claudeStages, stageAgentRef, stageEnvironmentRef } from '../executors/claude/stages.ts';
import type { PortClient } from '../port/client.ts';
import { type AgentConfig, type AgentSpec, type EnvironmentSpec, type FactorySpec } from '../spec.ts';
import { sameUrl } from '../utils/url.ts';

/** The Port MCP server is named after its host, for example `mcp.port.io`. */
const portMcpServerName = (mcpUrl: string) => new URL(mcpUrl).host;

const DEFAULT_SYSTEM_PROMPT =
	'You are a stage executor in a Port software factory line. Follow the instructions in each message ' +
	'and report your result with the Port MCP tool report_work_item.';

export type ResourceAction = 'create' | 'update' | 'use-existing' | 'create-with-defaults';

export type EnvironmentPlan = {
	name: string;
	action: ResourceAction;
	id?: string;
	params: EnvironmentCreateParams;
};

export type AgentPlan = {
	name: string;
	action: ResourceAction;
	id?: string;
	version?: number;
	params: AgentCreateParams;
};

export type AnthropicPlan = {
	environments: EnvironmentPlan[];
	agents: AgentPlan[];
	warnings: string[];
};

/** Anthropic ids by name, for every agent and environment the line references. */
export type ResolvedIds = {
	agents: Map<string, string>;
	environments: Map<string, string>;
};

/** Caller must load config with the Claude executor extension first (`loadConfig({ spec })` or `{ executors: ['claude'] }`). */
export const createAnthropicClient = (apiKey: string): Anthropic => new Anthropic({ apiKey });

const listAll = async <T>(items: AsyncIterable<T>): Promise<T[]> => {
	const all: T[] = [];
	for await (const item of items) {
		all.push(item);
	}
	return all;
};

/** Finds resources by name, warning once for each name the line uses that several resources share. */
const nameIndex = <T extends { id: string; name: string }>(items: T[], kind: string, warnings: string[]) => {
	const byName = new Map<string, T[]>();
	for (const item of items) {
		byName.set(item.name, [...(byName.get(item.name) ?? []), item]);
	}
	return (name: string): T | undefined => {
		const [first, ...others] = byName.get(name) ?? [];
		if (first && others.length > 0) {
			warnings.push(`${others.length + 1} Anthropic ${kind}s are named "${name}"; using ${first.id}`);
		}
		return first;
	};
};

export const SKILLS_METADATA_KEY = 'port_skills';

/**
 * Adds the Port MCP server and an always-allowed toolset for it; agents run unattended.
 * A declared server with the Port MCP URL is kept under its own name, and a declared toolset for it
 * (for example a tool allowlist) replaces the always-allowed one.
 */
export const withPortMcp = (config: AgentConfig, mcpUrl: string): AgentConfig => {
	const declared = (config.mcp_servers ?? []).find((server) => sameUrl(server.url, mcpUrl));
	const serverName = declared?.name ?? portMcpServerName(mcpUrl);
	const servers = (config.mcp_servers ?? []).filter((server) => server.name !== serverName);
	const tools = config.tools ?? [{ type: 'agent_toolset_20260401' }];
	const hasPortToolset = tools.some(
		(tool) => tool.type === 'mcp_toolset' && tool.mcp_server_name === serverName,
	);
	return {
		...config,
		mcp_servers: [...servers, declared ?? { type: 'url', name: serverName, url: mcpUrl }],
		tools: hasPortToolset
			? tools
			: [
					...tools,
					{
						type: 'mcp_toolset',
						mcp_server_name: serverName,
						default_config: { permission_policy: { type: 'always_allow' } },
					},
				],
	};
};

const agentParams = (name: string, agent: AgentSpec, defaultModel: string, mcpUrl: string): AgentCreateParams => {
	const config = agent.config ?? {};
	const skills = agent.skills ?? [];
	return {
		...(agent.port_mcp ? withPortMcp(config, mcpUrl) : config),
		...(skills.length > 0 && { metadata: { ...config.metadata, [SKILLS_METADATA_KEY]: skills.join(',') } }),
		name,
		model: agent.model ?? defaultModel,
		system: agent.system_prompt ?? DEFAULT_SYSTEM_PROMPT,
		...(agent.description !== undefined && { description: agent.description }),
	};
};

const environmentParams = (name: string, environment: EnvironmentSpec): EnvironmentCreateParams => ({
	name,
	config: environment.config ?? { type: 'cloud', networking: { type: 'unrestricted' } },
	...(environment.description !== undefined && { description: environment.description }),
	...(environment.scope !== undefined && { scope: environment.scope }),
});

/** Names the line needs that the YAML doesn't declare. */
const undeclaredNames = (spec: FactorySpec) => {
	const agents = new Set<string>();
	const environments = new Set<string>();
	for (const stage of claudeStages(spec)) {
		const agent = stageAgentRef(stage);
		if (agent && 'name' in agent && !(agent.name in spec.agents)) {
			agents.add(agent.name);
		}
		const environment = stageEnvironmentRef(stage, spec);
		if (environment && 'name' in environment && !(environment.name in spec.environments)) {
			environments.add(environment.name);
		}
	}
	return { agents, environments };
};

export type ExistingAgent = { id: string; name: string; version?: number };
export type ExistingEnvironment = { id: string; name: string; archived_at: string | null };

/** Pure planning step shared by the Anthropic API path and the Port catalog fallback path. */
export const buildAnthropicPlan = (
	existingAgents: ExistingAgent[],
	existingEnvironments: ExistingEnvironment[],
	spec: FactorySpec,
	mcpUrl: string,
): AnthropicPlan => {
	const warnings: string[] = [];
	const findAgent = nameIndex(existingAgents, 'agent', warnings);
	const findEnvironment = nameIndex(
		existingEnvironments.filter((environment) => environment.archived_at === null),
		'environment',
		warnings,
	);
	const undeclared = undeclaredNames(spec);

	const environments: EnvironmentPlan[] = [];
	// A declared environment is the source of truth, so an existing one is updated to match the YAML.
	for (const [name, environment] of Object.entries(spec.environments)) {
		const existing = findEnvironment(name);
		environments.push({
			name,
			action: existing ? 'update' : 'create',
			id: existing?.id,
			params: environmentParams(name, environment),
		});
	}
	for (const name of undeclared.environments) {
		const existing = findEnvironment(name);
		environments.push({
			name,
			action: existing ? 'use-existing' : 'create-with-defaults',
			id: existing?.id,
			params: environmentParams(name, {}),
		});
	}

	const agents: AgentPlan[] = [];
	for (const [name, agent] of Object.entries(spec.agents)) {
		const existing = findAgent(name);
		agents.push({
			name,
			action: existing ? 'update' : 'create',
			id: existing?.id,
			version: existing?.version,
			params: agentParams(name, agent, spec.defaults.model, mcpUrl),
		});
	}
	for (const name of undeclared.agents) {
		const existing = findAgent(name);
		agents.push({
			name,
			action: existing ? 'use-existing' : 'create-with-defaults',
			id: existing?.id,
			params: agentParams(name, { port_mcp: true }, spec.defaults.model, mcpUrl),
		});
	}

	return { environments, agents, warnings };
};

/** Reads Anthropic only: decides what to create, update or reuse. */
export const planAnthropic = async (client: Anthropic, spec: FactorySpec, mcpUrl: string): Promise<AnthropicPlan> => {
	const [existingAgents, existingEnvironments] = await Promise.all([
		listAll(client.beta.agents.list()),
		listAll(client.beta.environments.list()),
	]);
	return buildAnthropicPlan(existingAgents, existingEnvironments, spec, mcpUrl);
};

const PortCatalogEntitiesSchema = z.object({
	entities: z
		.array(
			z.object({
				identifier: z.string(),
				title: z.string().nullish(),
				properties: z.record(z.string(), z.unknown()).optional(),
			}),
		)
		.default([]),
});

const listPortEntities = async (port: PortClient, blueprint: string) => {
	const { status, body } = await port.request('GET', `/v1/blueprints/${blueprint}/entities`, { allow: [404] });
	if (status === 404) {
		return [];
	}
	const parsed = PortCatalogEntitiesSchema.safeParse(body);
	return parsed.success ? parsed.data.entities : [];
};

/**
 * Plans against Port's synced `claude_agent` and `claude_environment` entities when ANTHROPIC_API_KEY is not set.
 * Lets `--dry-run` and reuse-only installs work with Port credentials alone.
 */
export const planAnthropicFromPort = async (
	port: PortClient,
	spec: FactorySpec,
	mcpUrl: string,
): Promise<AnthropicPlan> => {
	const [agentEntities, envEntities] = await Promise.all([
		listPortEntities(port, 'claude_agent'),
		listPortEntities(port, 'claude_environment'),
	]);
	const existingAgents: ExistingAgent[] = agentEntities
		.filter((entity) => entity.properties?.archived !== true && !entity.properties?.archivedAt)
		.map((entity) => ({
			id: entity.identifier,
			name: entity.title ?? entity.identifier,
			version: typeof entity.properties?.version === 'number' ? entity.properties.version : undefined,
		}));
	const existingEnvironments: ExistingEnvironment[] = envEntities.map((entity) => {
		const archivedAt =
			typeof entity.properties?.archivedAt === 'string'
				? entity.properties.archivedAt
				: entity.properties?.archived === true
					? 'archived'
					: null;
		return {
			id: entity.identifier,
			name: entity.title ?? entity.identifier,
			archived_at: archivedAt,
		};
	});
	return buildAnthropicPlan(existingAgents, existingEnvironments, spec, mcpUrl);
};

/** Resource actions in the plan that require calling the Anthropic API to write. */
export const anthropicWriteActions = (plan: AnthropicPlan): string[] => [
	...plan.environments
		.filter((env) => env.action !== 'use-existing' || !env.id)
		.map((env) => `environment "${env.name}" (${env.action})`),
	...plan.agents
		.filter((agent) => agent.action !== 'use-existing' || !agent.id)
		.map((agent) => `agent "${agent.name}" (${agent.action})`),
];

/** Extracts already-resolved ids from a reuse-only plan without calling Anthropic. */
export const resolvedIdsFromPlan = (plan: AnthropicPlan): ResolvedIds => {
	const resolved: ResolvedIds = { agents: new Map(), environments: new Map() };
	for (const env of plan.environments) {
		if (env.id) {
			resolved.environments.set(env.name, env.id);
		}
	}
	for (const agent of plan.agents) {
		if (agent.id) {
			resolved.agents.set(agent.name, agent.id);
		}
	}
	return resolved;
};

/** Writes to Anthropic and returns the id of every agent and environment in the plan. */
export const applyAnthropic = async (client: Anthropic, plan: AnthropicPlan): Promise<ResolvedIds> => {
	const resolved: ResolvedIds = { agents: new Map(), environments: new Map() };

	for (const environment of plan.environments) {
		if (environment.action === 'update' && environment.id) {
			const { name: _name, ...params } = environment.params;
			await client.beta.environments.update(environment.id, params);
			console.log(`  updated environment ${environment.name} (${environment.id})`);
			resolved.environments.set(environment.name, environment.id);
			continue;
		}
		if (environment.id) {
			resolved.environments.set(environment.name, environment.id);
			continue;
		}
		const created = await client.beta.environments.create(environment.params);
		console.log(`  created environment ${environment.name} (${created.id})`);
		resolved.environments.set(environment.name, created.id);
	}

	for (const agent of plan.agents) {
		if (agent.action === 'use-existing' && agent.id) {
			resolved.agents.set(agent.name, agent.id);
			continue;
		}
		if (agent.action === 'update' && agent.id) {
			const metadata = { ...agent.params.metadata, [SKILLS_METADATA_KEY]: agent.params.metadata?.[SKILLS_METADATA_KEY] ?? null };
			await client.beta.agents.update(agent.id, { ...agent.params, metadata, version: agent.version });
			console.log(`  updated agent ${agent.name} (${agent.id})`);
			resolved.agents.set(agent.name, agent.id);
			continue;
		}
		const created = await client.beta.agents.create(agent.params);
		console.log(`  created agent ${agent.name} (${created.id})`);
		resolved.agents.set(agent.name, created.id);
	}

	return resolved;
};
