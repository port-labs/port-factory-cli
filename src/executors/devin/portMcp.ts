import { sameUrl } from '../../utils/url.ts';
import { listInstallations } from '../../integrations/list.ts';
import type { PortClient } from '../../port/client.ts';
import type { FactorySpec } from '../../spec.ts';
import { devinStages } from './stages.ts';
import { resolveInstallationId } from '../../stageSettings.ts';
const DEVIN_INTEGRATION_TYPE = 'devin';

export type DevinPortMcpCheck = { errors: string[]; warnings: string[] };

/** Fixed session secret name Devin Customize must bind in the Authorization header. */
const PORT_MCP_SESSION_SECRET = 'MCP_PORT_TOKEN';
const DEFAULT_DEVIN_HOST = 'https://api.devin.ai';

const hasEnablePortMcp = (value: unknown): boolean => {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	if (!Array.isArray(value) && (value as Record<string, unknown>).enablePortMcp === true) {
		return true;
	}
	if (Array.isArray(value)) {
		return value.some(hasEnablePortMcp);
	}
	return Object.values(value).some(hasEnablePortMcp);
};

const workflowsUseDevinPortMcp = (spec: FactorySpec): boolean =>
	Object.values(spec.workflows).some((workflow) => hasEnablePortMcp(workflow));

/** Devin stages use system.software_factory nodes with enablePortMcp even when the YAML omits workflow bodies. */
export const needsDevinPortMcpValidation = (spec: FactorySpec): boolean =>
	workflowsUseDevinPortMcp(spec) || devinStages(spec).length > 0;

/** Shown when enablePortMcp preflight fails so authors can fix Devin Customize without digging in docs. */
const devinPortMcpSetupGuide = (portMcpUrl: string): string =>
	[
		'How to set up Port MCP for Devin (one-time per Devin organization):',
		'',
		'1. In Devin: Customize → MCP servers → add an organization-scoped HTTP MCP server.',
		`   URL: ${portMcpUrl} (same as PORT_MCP_URL / factory-cli uses for this org).`,
		'2. Set the Authorization header to use the session secret placeholder, not a fixed token:',
		`   Authorization: Bearer \${${PORT_MCP_SESSION_SECRET}}`,
		'3. The Software Factory workflow nodes need enablePortMcp: true and an execution_identity so each',
		'   run gets a Port access token in that session secret.',
		'4. At runtime the Devin integration injects the per-run JWT into session_secrets; Devin substitutes it',
		'   into the MCP Authorization header when calling Port MCP (get_work_item, report_work_item, etc.).',
		'',
		'To re-check from the CLI (needs DEVIN_API_KEY + DEVIN_ORG_ID with access to list org MCP servers):',
		'  npx factory-cli validate-devin-port-mcp path/to/line.yaml',
	].join('\n');

const strConfig = (value: unknown): string | undefined =>
	typeof value === 'string' && value.length > 0 ? value : undefined;

const devinInstallationConfig = async (
	port: PortClient,
	spec: FactorySpec,
): Promise<{ orgId?: string; apiHost?: string }> => {
	const installed = await listInstallations(port, DEVIN_INTEGRATION_TYPE);
	if (installed.length === 0) {
		return {};
	}
	const installationId = resolveInstallationId(
		devinStages(spec),
		installed.map((integration) => integration.installationId),
	);
	if (installationId === undefined) {
		return {};
	}
	const { body } = await port.request('GET', `/v1/integration/${encodeURIComponent(installationId)}`);
	const config = (body as { integration?: { config?: Record<string, unknown> } }).integration?.config;
	if (typeof config !== 'object' || config === null) {
		return {};
	}
	return {
		orgId: strConfig(config.devinOrgId) ?? strConfig(config.devin_org_id),
		apiHost: strConfig(config.devinApiHost) ?? strConfig(config.devin_api_host),
	};
};

const devinCredentials = async (
	port: PortClient | undefined,
	spec: FactorySpec,
): Promise<{ apiKey: string; orgId: string; apiHost: string } | 'missing'> => {
	const fromPort = port === undefined ? {} : await devinInstallationConfig(port, spec);
	const apiKey = process.env.DEVIN_API_KEY;
	const orgId = process.env.DEVIN_ORG_ID ?? fromPort.orgId;
	if (!apiKey && !orgId) {
		return 'missing';
	}
	if (!apiKey || !orgId) {
		throw new Error(
			'Set DEVIN_API_KEY and DEVIN_ORG_ID (or install the Devin integration with devinOrgId) to validate Devin Port MCP setup',
		);
	}
	if (!apiKey.startsWith('cog_')) {
		throw new Error('DEVIN_API_KEY must be a cog_-prefixed Devin API key or personal access token');
	}
	const apiHost = (process.env.DEVIN_API_HOST ?? fromPort.apiHost ?? DEFAULT_DEVIN_HOST).replace(/\/$/, '');
	return { apiKey, orgId, apiHost };
};

const listOrgMcpServers = async (apiHost: string, orgId: string, apiKey: string): Promise<Record<string, unknown>[]> => {
	const response = await fetch(`${apiHost}/v3/organizations/${orgId}/mcp-servers?first=100`, {
		headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
	});
	if (!response.ok) {
		throw new Error(`Devin API ${response.status} on GET /mcp-servers: ${await response.text()}`);
	}
	const body = (await response.json()) as { items?: unknown[] };
	return (body.items ?? []).filter(
		(item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item),
	);
};

const portMcpConfigured = (server: Record<string, unknown>, expectedMcpUrl: string): boolean => {
	const url = server.url;
	if (typeof url !== 'string' || !sameUrl(url, expectedMcpUrl)) {
		return false;
	}
	const headers = server.headers;
	if (typeof headers !== 'object' || headers === null) {
		return false;
	}
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === 'authorization' && typeof value === 'string') {
			return value.includes(`\${${PORT_MCP_SESSION_SECRET}}`);
		}
	}
	return false;
};

export const checkDevinPortMcp = async (
	spec: FactorySpec,
	expectedMcpUrl: string,
	port?: PortClient,
): Promise<DevinPortMcpCheck> => {
	if (!needsDevinPortMcpValidation(spec)) {
		return { errors: [], warnings: [] };
	}

	try {
		const creds = await devinCredentials(port, spec);
		if (creds === 'missing') {
			return {
				errors: [
					'This install uses Devin executor stage(s) or workflow nodes with enablePortMcp; runs need Port MCP in Devin Customize.',
					'The CLI cannot call Devin to verify that setup without DEVIN_API_KEY (cog_ service-user key).',
					'DEVIN_ORG_ID can be omitted when the Port Devin integration config includes devinOrgId.',
					'',
					devinPortMcpSetupGuide(expectedMcpUrl),
				],
				warnings: [],
			};
		}

		const servers = await listOrgMcpServers(creds.apiHost, creds.orgId, creds.apiKey);
		if (servers.some((server) => portMcpConfigured(server, expectedMcpUrl))) {
			return { errors: [], warnings: [] };
		}

		return {
			errors: [
				`No organization MCP server in Devin matches URL ${expectedMcpUrl} with`,
				`Authorization header using session secret \${${PORT_MCP_SESSION_SECRET}}.`,
				...(servers.length > 0
					? [
							`Found ${servers.length} org MCP server(s) in Devin; none matched URL + Authorization binding.`,
							`Common mistakes: URL typo, Bearer token pasted literally instead of \${${PORT_MCP_SESSION_SECRET}}, or wrong secret key name.`,
						]
					: ['Devin returned no organization MCP servers for this org.']),
				'',
				devinPortMcpSetupGuide(expectedMcpUrl),
			],
			warnings: [],
		};
	} catch (error) {
		return { errors: [error instanceof Error ? error.message : String(error)], warnings: [] };
	}
};