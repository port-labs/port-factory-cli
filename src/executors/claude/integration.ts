import { z } from 'zod';

import { pollUntil } from '../../poll.ts';
import type { PortClient } from '../../port/client.ts';
import { type Integration, IntegrationSchema, listInstallations } from '../../integrations/list.ts';
import { DEFAULT_INSTALLATION_ID } from '../../spec.ts';

export const CLAUDE_INTEGRATION_TYPE = 'claude-managed-agents';

/** Claude stages run as `trigger_agent` actions, which an integration only picks up with actions processing on. */
export const claudeActionsDisabledMessage = (installationId: string) =>
	`The Claude integration "${installationId}" has actions processing turned off, so Claude stages would stay queued. ` +
	`Turn on "Actions processing" in its settings in Port's data sources page, or use --installation-id to install a new one.`;

export type ClaudeInstallationChoice = { installationId: string; install: boolean };

/** An explicit id is used as is, installed when missing. Otherwise the org's only installation, or the default one. */
export const chooseClaudeInstallation = (installed: string[], explicit: string | undefined): ClaudeInstallationChoice => {
	if (explicit) {
		return { installationId: explicit, install: !installed.includes(explicit) };
	}
	const [only, ...others] = installed;
	if (only === undefined) {
		return { installationId: DEFAULT_INSTALLATION_ID, install: true };
	}
	if (others.length === 0) {
		return { installationId: only, install: false };
	}
	throw new Error(
		`The org has several Claude installations (${installed.join(', ')}). Choose one with integration.installation_id or --installation-id.`,
	);
};

const secretName = (installationId: string, field: string) => {
	const words = `${installationId}_${CLAUDE_INTEGRATION_TYPE}_${field}`.match(
		/[A-Z]{2,}(?=[A-Z][a-z]+|[^A-Za-z]|$)|[A-Z]?[a-z]+|[A-Z]|[0-9]+/g,
	);
	return `_${(words ?? []).join('_').toUpperCase()}`;
};

const upsertSecret = async (port: PortClient, name: string, value: string) => {
	const { status } = await port.request('POST', '/v1/organization/secrets', {
		body: { secretName: name, secretValue: value, description: 'Created by factory-cli' },
		allow: [409],
	});
	if (status === 409) {
		await port.request('PATCH', `/v1/organization/secrets/${encodeURIComponent(name)}`, {
			body: { secretValue: value },
		});
	}
};

export const installClaudeIntegration = async (
	port: PortClient,
	installationId: string,
	anthropicApiKey: string,
	githubToken: string | undefined,
) => {
	const integrationSpec: Record<string, string> = {};

	const anthropicSecret = secretName(installationId, 'anthropicApiKey');
	await upsertSecret(port, anthropicSecret, anthropicApiKey);
	integrationSpec.anthropicApiKey = anthropicSecret;

	if (githubToken) {
		const githubSecret = secretName(installationId, 'githubAuthorizationToken');
		await upsertSecret(port, githubSecret, githubToken);
		integrationSpec.githubAuthorizationToken = githubSecret;
	}

	await port.request('POST', '/v1/integration', {
		body: {
			installationId,
			installationAppType: CLAUDE_INTEGRATION_TYPE,
			installationType: 'Saas',
			config: {},
			actionsProcessingEnabled: true,
			spec: { integrationSpec, appSpec: { liveEventsEnabled: true, actionsProcessingEnabled: true } },
		},
	});
	console.log(`  installed the Claude managed agents integration "${installationId}"`);
};

const integrationStatus = (integration: Integration) => integration.statusInfo?.integrationStatus?.status;

export const waitForClaudeIntegration = async (port: PortClient, installationId: string) => {
	await pollUntil(`integration "${installationId}" to run`, async () => {
		const { body } = await port.request('GET', `/v1/integration/${encodeURIComponent(installationId)}`);
		const parsed = z.object({ integration: IntegrationSchema }).safeParse(body);
		const status = parsed.success ? integrationStatus(parsed.data.integration) : undefined;
		if (status === 'Error' || status === 'UnHealthy') {
			throw new Error(`Integration "${installationId}" is ${status}. Check it in Port's data sources page.`);
		}
		return status === 'Running';
	});
	console.log(`  integration "${installationId}" is running`);
};

export const resolveClaudeInstallation = async (
	port: PortClient,
	explicitInstallationId: string | undefined,
): Promise<{ installationId: string; needsInstall: boolean; actionsProcessingOff: boolean }> => {
	const installations = await listInstallations(port, CLAUDE_INTEGRATION_TYPE);
	const chosen = chooseClaudeInstallation(
		installations.map((integration) => integration.installationId),
		explicitInstallationId,
	);
	const existing = installations.find((integration) => integration.installationId === chosen.installationId);
	return {
		installationId: chosen.installationId,
		needsInstall: chosen.install,
		actionsProcessingOff: existing !== undefined && existing.actionsProcessingEnabled === false,
	};
};