import { z } from 'zod';

import type { PortClient } from '../port/client.ts';
import { type FactorySpec, serviceAccounts } from '../spec.ts';

const USER_BLUEPRINT = '_user';
const SERVICE_ACCOUNT_TYPE = 'Service Account';

export type ServiceAccountPlan = { identifier: string; action: 'create' | 'reuse'; role: string; title: string };

const ExistingUserSchema = z.object({
	entity: z.object({ properties: z.looseObject({ port_type: z.string().nullish() }) }),
});

/** Reads only: which service accounts are created. An existing user is reused as is, and must be a service account. */
export const planServiceAccounts = async (
	port: PortClient,
	spec: FactorySpec,
): Promise<{ plans: ServiceAccountPlan[]; errors: string[] }> => {
	const plans: ServiceAccountPlan[] = [];
	const errors: string[] = [];
	for (const [identifier, account] of serviceAccounts(spec)) {
		const path = `/v1/blueprints/${USER_BLUEPRINT}/entities/${encodeURIComponent(identifier)}`;
		const { status, body } = await port.request('GET', path, { allow: [404] });
		const title = account.title ?? identifier.split('@')[0] ?? identifier;
		if (status === 404) {
			plans.push({ identifier, action: 'create', role: account.role, title });
			continue;
		}
		const existing = ExistingUserSchema.safeParse(body);
		if (existing.success && existing.data.entity.properties.port_type !== SERVICE_ACCOUNT_TYPE) {
			errors.push(`User "${identifier}" exists in the org but isn't a service account`);
		}
		plans.push({ identifier, action: 'reuse', role: account.role, title });
	}
	return { plans, errors };
};

export type Credentials = { clientId: string; clientSecret: string };

const CredentialsSchema = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) });
const CreatedSchema = z.object({ additionalData: z.object({ credentials: CredentialsSchema }) });

/**
 * Creates the missing accounts, and returns their client credentials by identifier. Port shows them only in this
 * response; they're kept in memory to connect the accounts to MCP servers, and never printed or saved.
 */
export const applyServiceAccounts = async (
	port: PortClient,
	plans: ServiceAccountPlan[],
): Promise<Map<string, Credentials>> => {
	const credentials = new Map<string, Credentials>();
	for (const plan of plans) {
		if (plan.action === 'reuse') {
			continue;
		}
		const { body } = await port.request('POST', `/v1/blueprints/${USER_BLUEPRINT}/entities`, {
			body: {
				identifier: plan.identifier,
				title: plan.title,
				icon: 'User',
				properties: { port_type: SERVICE_ACCOUNT_TYPE, port_role: plan.role, status: 'Active' },
				relations: {},
			},
		});
		const created = CreatedSchema.safeParse(body);
		if (created.success) {
			credentials.set(plan.identifier, created.data.additionalData.credentials);
		}
		console.log(`  created service account ${plan.identifier} (${plan.role})`);
	}
	return credentials;
};

/** New client credentials for an existing account; its old ones stop working. */
export const rotateCredentials = async (port: PortClient, identifier: string): Promise<Credentials> => {
	const { body } = await port.request('POST', `/v1/rotate-credentials/${encodeURIComponent(identifier)}`);
	const parsed = z.object({ credentials: CredentialsSchema }).safeParse(body);
	if (!parsed.success) {
		throw new Error(`Port did not return new credentials for ${identifier}`);
	}
	return parsed.data.credentials;
};
