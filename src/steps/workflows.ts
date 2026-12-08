import type { PortClient } from '../port/client.ts';
import type { FactorySpec } from '../spec.ts';

/** Replaced in every string of a workflow, since `{{ }}` belongs to workflow templates. */
const API_URL_TOKEN = '${PORT_API_URL}';

export type WorkflowPlan = { identifier: string; action: 'create' | 'update'; body: Record<string, unknown> };

const substitute = (value: unknown, apiUrl: string): unknown => {
	if (typeof value === 'string') {
		return value.replaceAll(API_URL_TOKEN, apiUrl);
	}
	if (Array.isArray(value)) {
		return value.map((item) => substitute(item, apiUrl));
	}
	if (typeof value === 'object' && value !== null) {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, apiUrl)]));
	}
	return value;
};

const exists = async (port: PortClient, identifier: string) =>
	(await port.request('GET', `/v1/workflows/${encodeURIComponent(identifier)}`, { allow: [404] })).status !== 404;

/** Reads only: whether each workflow of the file is created or updated. */
export const planWorkflows = async (port: PortClient, spec: FactorySpec, apiUrl: string): Promise<WorkflowPlan[]> => {
	const plans: WorkflowPlan[] = [];
	for (const [identifier, workflow] of Object.entries(spec.workflows)) {
		const body: Record<string, unknown> = { allowAnyoneToViewRuns: true };
		for (const [key, value] of Object.entries(workflow)) {
			body[key] = substitute(value, apiUrl);
		}
		body.identifier = identifier;
		plans.push({ identifier, action: (await exists(port, identifier)) ? 'update' : 'create', body });
	}
	return plans;
};

export const applyWorkflows = async (port: PortClient, plans: WorkflowPlan[]): Promise<void> => {
	for (const plan of plans) {
		if (plan.action === 'create') {
			await port.request('POST', '/v1/workflows', { body: plan.body });
		} else {
			await port.request('PUT', `/v1/workflows/${encodeURIComponent(plan.identifier)}`, { body: plan.body });
		}
		console.log(`  ${plan.action === 'create' ? 'created' : 'updated'} workflow ${plan.identifier}`);
	}
};
