import { z } from 'zod';

import { PortClient } from '../port/client.ts';
import { DEFAULT_GITHUB_MCP_TOOLS, type FactorySpec, secretTemplate, serviceAccounts } from '../spec.ts';
import { type Credentials, rotateCredentials } from './serviceAccounts.ts';

const MCP_SERVER_BLUEPRINT = '_mcp_server';

export type GithubMcpPlan = {
	identifier: string;
	/** `use` and `missing`: a shared file owns the server (`github.mcp.existing`), so this file only connects to it. */
	action: 'create' | 'update' | 'use' | 'missing';
	/** Undefined when a shared file owns the server: this file doesn't write it. */
	entity?: Record<string, unknown>;
	/** Service accounts to connect, so Port MCP lists the server's tools when an agent runs as them. */
	accounts: string[];
};

/** Reads only. Undefined when the file has no `github` section, or sets `github.mcp: false`. */
export const planGithubMcp = async (port: PortClient, spec: FactorySpec): Promise<GithubMcpPlan | undefined> => {
	const mcp = spec.github?.mcp;
	if (!spec.github || mcp === false || mcp === undefined) {
		return undefined;
	}
	const accounts = [...serviceAccounts(spec).keys()];
	const path = `/v1/blueprints/${MCP_SERVER_BLUEPRINT}/entities/${encodeURIComponent(mcp.identifier)}`;
	const { status } = await port.request('GET', path, { allow: [404] });
	if ('existing' in mcp) {
		return { identifier: mcp.identifier, action: status === 404 ? 'missing' : 'use', accounts };
	}
	const tools = mcp.allowed_tools ?? DEFAULT_GITHUB_MCP_TOOLS;
	const entity = {
		identifier: mcp.identifier,
		title: mcp.title,
		icon: 'Github',
		properties: {
			url: mcp.url,
			description: "GitHub's MCP server with the org's GitHub token, for the factory's agents",
			allowed_tools: tools.map((tool) => `${mcp.identifier}_${tool}`),
			headers: { ...mcp.headers, Authorization: secretTemplate(spec.github.token_secret) },
			exposed: true,
		},
		relations: {},
	};
	return { identifier: mcp.identifier, action: status === 404 ? 'create' : 'update', entity, accounts };
};

/** A line must not install before the shared file that defines its GitHub MCP server. */
export const githubMcpErrors = (plan: GithubMcpPlan | undefined): string[] =>
	plan?.action === 'missing'
		? [
				`The MCP server "${plan.identifier}" does not exist. Install the shared file that defines it ` +
					`(a file without a line, with a github.mcp section) before this line.`,
			]
		: [];

const SessionTokenSchema = z.object({ sessionToken: z.string().min(1) });
const UserServerSchema = z.object({ server: z.looseObject({ usable: z.boolean().nullish() }) });

/** Connects one account the way the Port UI's "Connect" button does, signed in as that account. */
const connect = async (portApiUrl: string, serverId: string, account: string, credentials: Credentials) => {
	const asAccount = new PortClient(portApiUrl, credentials.clientId, credentials.clientSecret);
	const server = encodeURIComponent(serverId);
	const { body } = await asAccount.request('GET', `/v1/mcp/oauth2/servers/${server}/session-token`);
	const session = SessionTokenSchema.safeParse(body);
	if (!session.success) {
		throw new Error(`Port did not return an MCP session token for ${account}`);
	}
	// A server with headers instead of OAuth connects right away, and redirects to the app.
	await asAccount.request('GET', `/v1/mcp/oauth2/authenticate?session_token=${encodeURIComponent(session.data.sessionToken)}`, {
		allow: [302],
	});
	const check = UserServerSchema.safeParse((await asAccount.request('GET', `/v1/mcp/user/servers/${server}`)).body);
	if (!check.success || check.data.server.usable !== true) {
		throw new Error(
			`${account} is connected to the MCP server "${serverId}", but Port can't use it. ` +
				`Check its URL and that the token secret holds a valid GitHub token.`,
		);
	}
};

/**
 * Creates or updates the GitHub MCP server (unless a shared file owns it), then connects each service account to it. An account the CLI just
 * created uses the credentials Port returned; an existing one gets new credentials, which the factory doesn't use.
 */
export const applyGithubMcp = async (
	port: PortClient,
	portApiUrl: string,
	plan: GithubMcpPlan,
	created: Map<string, Credentials>,
): Promise<void> => {
	if (plan.entity) {
		await port.request('POST', `/v1/blueprints/${MCP_SERVER_BLUEPRINT}/entities?upsert=true&merge=false`, {
			body: plan.entity,
		});
		console.log(`  ${plan.action === 'create' ? 'created' : 'updated'} MCP server ${plan.identifier}`);
	}
	for (const account of plan.accounts) {
		const credentials = created.get(account) ?? (await rotateCredentials(port, account));
		await connect(portApiUrl, plan.identifier, account, credentials);
		console.log(`  connected ${account} to ${plan.identifier}`);
	}
};
