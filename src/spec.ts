import { readFile } from 'node:fs/promises';

import type { AgentCreateParams } from '@anthropic-ai/sdk/resources/beta/agents/agents';
import type { EnvironmentCreateParams } from '@anthropic-ai/sdk/resources/beta/environments/environments';
import { parse } from 'yaml';
import { z } from 'zod';

import { executorSpecErrors } from './executors/validateSpec.ts';
import { lineLimitErrors } from './lineLimits.ts';
import { PermissionsSchema } from './permissions.ts';

export const DEFAULT_INSTALLATION_ID = 'claude-mngd-agnts';
export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const SERVICE_ACCOUNT_DOMAIN = '@serviceaccounts.getport.io';
/**
 * The least-privileged role. Reporting needs the right to update the line's work items, which a member doesn't have by
 * default: grant it to the account (or to a team it belongs to) with a `permissions` file.
 */
export const DEFAULT_SERVICE_ACCOUNT_ROLE = 'Member';

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** Passed to Anthropic as is; Anthropic validates the contents. */
export type AgentConfig = Omit<AgentCreateParams, 'name' | 'model' | 'system' | 'description' | 'betas'>;
type EnvironmentConfig = NonNullable<EnvironmentCreateParams['config']>;

const orEmpty = <T extends z.ZodType>(schema: T) => z.preprocess((value) => value ?? {}, schema);

const EnvironmentSpecSchema = z.strictObject({
	description: z.string().optional(),
	scope: z.enum(['organization', 'account']).optional(),
	config: z.custom<EnvironmentConfig>(isObject, 'config must be an object').optional(),
});

const AgentSpecSchema = z.strictObject({
	model: z.string().optional(),
	description: z.string().optional(),
	system_prompt: z.string().optional(),
	port_mcp: z.boolean().default(true),
	/** Identifiers of `_ai_skill` entities, stored in the agent's metadata. */
	skills: z.array(z.string().min(1)).optional(),
	config: z.custom<AgentConfig>(isObject, 'config must be an object').optional(),
});

const ServiceAccountSpecSchema = z.strictObject({
	title: z.string().min(1).optional(),
	/** `port_role` of the new user; an existing one is never changed. */
	role: z.string().min(1).default(DEFAULT_SERVICE_ACCOUNT_ROLE),
});

/** The GitHub MCP server's tools that open, update, review and merge pull requests, without the server's prefix. */
export const DEFAULT_GITHUB_MCP_TOOLS = [
	'add_comment_to_pending_review',
	'add_reply_to_pull_request_comment',
	'create_branch',
	'create_pull_request',
	'list_branches',
	'list_pull_requests',
	'merge_pull_request',
	'pull_request_read',
	'pull_request_review_write',
	'search_pull_requests',
	'update_pull_request',
	'update_pull_request_branch',
];

const GithubMcpSpecSchema = z.strictObject({
	/** The `_mcp_server` entity; Port MCP prefixes its tools with it (`github_create_pull_request`). */
	identifier: z.string().min(1).default('github'),
	title: z.string().min(1).default('GitHub'),
	url: z.string().url().default('https://api.githubcopilot.com/mcp/'),
	/** Tool names without the prefix; defaults to DEFAULT_GITHUB_MCP_TOOLS. */
	allowed_tools: z.array(z.string().min(1)).optional(),
	/**
	 * Extra request headers for the server, for example `X-MCP-Toolsets: default,actions` to add GitHub's Actions tools
	 * (a tool in `allowed_tools` that the server does not offer never reaches the agent). `Authorization` always comes
	 * from `token_secret`, so it can't be set here.
	 */
	headers: z
		.record(z.string().min(1), z.string())
		.refine((headers) => !Object.keys(headers).some((name) => name.toLowerCase() === 'authorization'), {
			message: '`Authorization` is set from github.token_secret; remove it from github.mcp.headers',
		})
		.optional(),
});

/**
 * A line that uses a GitHub MCP server which a shared file (no `line`) installs: the line only connects its service
 * accounts to it. The server must already exist, and its title, tools and headers are the shared file's.
 */
const GithubMcpExistingSpecSchema = z.strictObject({
	identifier: z.string().min(1),
	existing: z.literal(true),
});

const GithubSpecSchema = z.strictObject({
	/**
	 * An org secret holding a GitHub token, such as the one Port's GitHub app rotates
	 * (`__GITHUB_OCEAN_<installation>_<org>_ACCESS_TOKEN`; a system secret must end in `_ACCESS_TOKEN`). Used by the
	 * GitHub MCP server, and by every Claude stage's mounted repos as `executor_settings.git_access_token`.
	 */
	token_secret: z.string().min(1),
	/**
	 * The GitHub MCP server, reached through Port MCP by the service accounts; `false` to leave it out. A file without a
	 * `line` installs it (the org-wide server). A line can instead set `existing: true` to only connect to it.
	 */
	mcp: orEmpty(z.union([z.literal(false), GithubMcpExistingSpecSchema, GithubMcpSpecSchema])),
});

/** Claude-only shortcuts; every other key is passed to Port unchanged. */
const StageSpecSchema = z.looseObject({
	identifier: z.string().min(1),
	executor: z.string().min(1),
	agent: z.string().min(1).optional(),
	agent_id: z.string().min(1).optional(),
	environment: z.string().min(1).optional(),
	environment_id: z.string().min(1).optional(),
	instructions: z.string().optional(),
	session: z.record(z.string(), z.unknown()).optional(),
	installation_id: z.string().min(1).optional(),
	executor_settings: z.record(z.string(), z.unknown()).optional(),
});

const LineSpecSchema = z.looseObject({
	identifier: z.string().min(1),
	title: z.string().min(1),
	stages: z.array(StageSpecSchema).default([]),
});

/** A Jira integration that files work items on the line. The jq fields run on each Jira issue. */
const JiraIntakeSchema = z.strictObject({
	type: z.literal('jira'),
	/** The org's only Jira integration when not set. */
	installation_id: z.string().min(1).optional(),
	/** jq: which issues become work items. */
	query: z.string().min(1),
	/** Narrows what Jira sends, so a resync fetches less. */
	jql: z.string().min(1).optional(),
	title: z.string().min(1).optional(),
	description: z.string().min(1).optional(),
	/** jq: the link to the issue. Replaces the default, which takes the host from `.self`. */
	source_url: z.string().min(1).optional(),
});

/** A GitHub Ocean integration (`github-ocean`) that files GitHub issues as work items on the line. */
const GithubIntakeSchema = z.strictObject({
	type: z.literal('github'),
	/** The org's only GitHub Ocean integration when not set. */
	installation_id: z.string().min(1).optional(),
	/** jq: which issues become work items. Pull requests returned by GitHub's issues API are excluded automatically. */
	query: z.string().min(1).default('true'),
	/** Issue state synced from GitHub (defaults to GitHub Ocean's default, `open`). */
	state: z.enum(['open', 'closed', 'all']).optional(),
	/** Only sync issues that have all listed labels. */
	labels: z.array(z.string().min(1)).min(1).optional(),
	/** GitHub repository search query (e.g. `org:my-org` or `repo:my-org/my-repo`) passed as `selector.repoSearch.query`. */
	repo_search: z.string().min(1).optional(),
	title: z.string().min(1).optional(),
	description: z.string().min(1).optional(),
	/** jq: the link to the issue. Defaults to `.html_url`. */
	source_url: z.string().min(1).optional(),
});

const IntakeSchema = z.discriminatedUnion('type', [JiraIntakeSchema, GithubIntakeSchema]);

const FactorySpecSchema = z.strictObject({
	integration: orEmpty(
		z.strictObject({
			/** When set, this installation is used, and installed when the org doesn't have it. */
			installation_id: z.string().min(1).optional(),
		}),
	),
	defaults: orEmpty(
		z.strictObject({
			model: z.string().min(1).default(DEFAULT_MODEL),
			environment: z.string().min(1).optional(),
		}),
	),
	environments: z.record(z.string(), orEmpty(EnvironmentSpecSchema)).default({}),
	agents: z.record(z.string(), orEmpty(AgentSpecSchema)).default({}),
	/** Workflow bodies keyed by identifier, sent to the workflows API as is; Port validates them. */
	workflows: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
	/**
	 * Blueprints that shared workflows read and write, keyed by identifier, sent to the blueprints API as is. Org-wide,
	 * so only allowed in files without a line. An update replaces the whole blueprint.
	 */
	blueprints: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
	intake: z.array(IntakeSchema).default([]),
	/** Entity permissions of org-wide blueprints, the factory ones or any other. Only allowed in files without a line. */
	permissions: PermissionsSchema.default({}),
	/** Service accounts keyed by email; created when missing, along with every stage's execution identity. */
	service_accounts: z.record(z.string(), orEmpty(ServiceAccountSpecSchema)).default({}),
	github: GithubSpecSchema.optional(),
	/** Omit for shared files with only workflows and/or permissions (org-wide side-effects, no factory line). */
	line: LineSpecSchema.optional(),
});

export type EnvironmentSpec = z.infer<typeof EnvironmentSpecSchema>;
export type AgentSpec = z.infer<typeof AgentSpecSchema>;
export type StageSpec = z.infer<typeof StageSpecSchema>;
export type FactorySpec = z.infer<typeof FactorySpecSchema>;
export type JiraIntake = z.infer<typeof JiraIntakeSchema>;
export type GithubIntake = z.infer<typeof GithubIntakeSchema>;
export type Intake = z.infer<typeof IntakeSchema>;
export type ServiceAccountSpec = z.infer<typeof ServiceAccountSpecSchema>;
export type GithubMcpSpec = z.infer<typeof GithubMcpSpecSchema>;

/** A Port template for an org secret, resolved where it's used. */
export const secretTemplate = (name: string) => `{{ .secrets["${name}"] }}`;

/** An agent or environment reference: a name to resolve (declared or not), or an id used as is. */
export type Ref = { name: string } | { id: string };

/** Ids by name while planning a line install (placeholders for resources not created yet). */
export type IdLookup = { agents: Map<string, string>; environments: Map<string, string> };

export const stagesByExecutor = (spec: FactorySpec, executor: string): StageSpec[] =>
	(spec.line?.stages ?? []).filter((stage) => stage.executor === executor);

/** True when the file only has shared org-wide parts: workflows, blueprints and/or permissions (no line, agents, environments, or intake). */
export const isSharedOnly = (spec: FactorySpec): boolean =>
	spec.line === undefined &&
	Object.keys(spec.agents).length === 0 &&
	Object.keys(spec.environments).length === 0 &&
	spec.intake.length === 0;

const ExecutionIdentitySchema = z.object({ type: z.literal('service_account'), identifier: z.string() });

/** Service accounts the file names: the declared ones, then every stage's execution identity. */
export const serviceAccounts = (spec: FactorySpec): Map<string, ServiceAccountSpec> => {
	const accounts = new Map(Object.entries(spec.service_accounts));
	for (const stage of spec.line?.stages ?? []) {
		const identity = ExecutionIdentitySchema.safeParse(stage.executor_settings?.execution_identity);
		if (identity.success && !accounts.has(identity.data.identifier)) {
			accounts.set(identity.data.identifier, { role: DEFAULT_SERVICE_ACCOUNT_ROLE });
		}
	}
	return accounts;
};
/** True when the file points at a GitHub MCP server that a shared file installs, instead of defining it. */
export const usesExistingGithubMcp = (spec: FactorySpec): boolean => {
	const mcp = spec.github?.mcp;
	return typeof mcp === 'object' && 'existing' in mcp;
};

/** True when the file defines the GitHub MCP server itself. */
const definesGithubMcp = (spec: FactorySpec): boolean => {
	const mcp = spec.github?.mcp;
	return typeof mcp === 'object' && !('existing' in mcp);
};

const validate = (spec: FactorySpec): string[] => {
	const errors: string[] = [];
	if (
		!spec.line &&
		Object.keys(spec.workflows).length === 0 &&
		Object.keys(spec.blueprints).length === 0 &&
		Object.keys(spec.permissions).length === 0 &&
		!definesGithubMcp(spec)
	) {
		errors.push(
			'Set line, or define workflows, blueprints, permissions and/or a github.mcp server (shared install without a line)',
		);
	}
	if (!spec.line && usesExistingGithubMcp(spec)) {
		errors.push('github.mcp.existing only works in a file with a line: a file without one installs the server');
	}
	if (spec.line && Object.keys(spec.blueprints).length > 0) {
		errors.push(
			'blueprints are org-wide and shared by every line, so they go in their own file without a line (workflows, blueprints and/or permissions only)',
		);
	}
	if (spec.line && Object.keys(spec.permissions).length > 0) {
		errors.push(
			'permissions are org-wide and shared by every line, so they go in their own file without a line (workflows and/or permissions only)',
		);
	}
	if (!spec.line && spec.intake.length > 0) {
		errors.push('intake requires line (intake resources file work items on a line)');
	}
	const intakeInstallations = spec.intake.map((intake) => `${intake.type}:${intake.installation_id ?? '(default)'}`);
	if (new Set(intakeInstallations).size < intakeInstallations.length) {
		errors.push('intake: each integration can appear once per line, since the line has one mapping per integration');
	}
	for (const identifier of serviceAccounts(spec).keys()) {
		if (!identifier.endsWith(SERVICE_ACCOUNT_DOMAIN) || identifier.length === SERVICE_ACCOUNT_DOMAIN.length) {
			errors.push(`Service account "${identifier}": its email must end with ${SERVICE_ACCOUNT_DOMAIN}`);
		}
	}
	if (spec.line) {
		errors.push(...lineLimitErrors(spec.line));
	}
	errors.push(...executorSpecErrors(spec));
	return errors;
};

export const loadSpec = async (path: string): Promise<FactorySpec> => {
	const raw: unknown = parse(await readFile(path, 'utf8'));
	const result = FactorySpecSchema.safeParse(raw);
	if (!result.success) {
		throw new Error(`Invalid factory file ${path}:\n${z.prettifyError(result.error)}`);
	}
	const errors = validate(result.data);
	if (errors.length > 0) {
		throw new Error(`Invalid factory file ${path}:\n${errors.map((error) => `  - ${error}`).join('\n')}`);
	}
	return result.data;
};
