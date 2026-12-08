import type { FactorySpec } from './spec.ts';

const REGIONS = {
	eu: { api: 'https://api.port.io', mcp: 'https://mcp.port.io/v1' },
	us: { api: 'https://api.us.port.io', mcp: 'https://mcp.us.port.io/v1' },
} as const;

export type PortConfigCore = {
	portClientId: string;
	portClientSecret: string;
	portApiUrl: string;
	portMcpUrl: string;
	githubToken: string | undefined;
};

/** Merged Port core plus optional per-executor config slices. */
export type Config = PortConfigCore & {
	anthropicApiKey?: string;
	devinApiKey?: string;
	devinOrgId?: string;
	devinApiHost?: string;
};

export type LoadConfigOptions =
	| { spec: FactorySpec }
	| { executors: string[]; requireExtensions?: boolean }
	| undefined;

const isRegion = (value: string): value is keyof typeof REGIONS => value in REGIONS;

export const loadPortConfig = (): PortConfigCore => {
	const region = process.env.PORT_REGION ?? 'eu';
	if (!isRegion(region)) {
		throw new Error(`PORT_REGION must be one of: ${Object.keys(REGIONS).join(', ')}`);
	}
	return {
		portClientId: required('PORT_CLIENT_ID'),
		portClientSecret: required('PORT_CLIENT_SECRET'),
		portApiUrl: (process.env.PORT_API_URL ?? REGIONS[region].api).replace(/\/$/, ''),
		portMcpUrl: process.env.PORT_MCP_URL ?? REGIONS[region].mcp,
		githubToken: process.env.GITHUB_TOKEN || undefined,
	};
};

export const required = (name: string): string => {
	const value = process.env[name];
	if (!value) {
		throw new Error(`Missing environment variable ${name}`);
	}
	return value;
};

export const optionalEnv = (name: string): string | undefined => {
	const value = process.env[name];
	return value && value.length > 0 ? value : undefined;
};
