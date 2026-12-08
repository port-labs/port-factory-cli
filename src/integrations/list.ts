import { z } from 'zod';

import type { PortClient } from '../port/client.ts';

export const IntegrationSchema = z.looseObject({
	installationId: z.string(),
	integrationType: z.string().nullish(),
	actionsProcessingEnabled: z.boolean().nullish(),
	statusInfo: z
		.looseObject({ integrationStatus: z.looseObject({ status: z.string().optional() }).nullish() })
		.nullish(),
});

export type Integration = z.infer<typeof IntegrationSchema>;

export const listInstallations = async (port: PortClient, integrationType: string): Promise<Integration[]> => {
	const { body } = await port.request('GET', '/v1/integration');
	const parsed = z.object({ integrations: z.array(IntegrationSchema) }).safeParse(body);
	if (!parsed.success) {
		throw new Error('Unexpected response from GET /v1/integration');
	}
	return parsed.data.integrations.filter((integration) => integration.integrationType === integrationType);
};