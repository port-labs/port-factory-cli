import {
	type AnthropicPlan,
	applyAnthropic,
	createAnthropicClient,
	planAnthropic,
} from '../../anthropic/agents.ts';
import { type Config } from '../../config.ts';
import { loadConfig } from '../loadConfig.ts';
import { type ClaudeConfigRequired, requireClaudeConfig } from './config.ts';
import type { PortClient } from '../../port/client.ts';
import type { FactorySpec, IdLookup } from '../../spec.ts';
import { type LinePayload, lineAgentIds } from '../../steps/createLine.ts';
import { waitForAgents } from '../../steps/waitForAgents.ts';
import {
	claudeActionsDisabledMessage,
	installClaudeIntegration,
	resolveClaudeInstallation,
	waitForClaudeIntegration,
} from './integration.ts';
import { needsClaudeTooling } from './stages.ts';

const emptyAnthropicPlan = (): AnthropicPlan => ({ environments: [], agents: [], warnings: [] });

/** Port config plus required executor extensions for this YAML. */
export const loadInstallConfig = (spec: FactorySpec): { config: Config; claudeConfig?: ClaudeConfigRequired } => {
	const config = loadConfig({ spec });
	if (!needsClaudeTooling(spec)) {
		return { config };
	}
	return { config, claudeConfig: requireClaudeConfig(config) };
};

export type ClaudeInstallPlan = {
	anthropicPlan: AnthropicPlan;
	installationId: string;
	needsInstall: boolean;
	actionsProcessingOff: boolean;
};

export const planClaudeInstall = async (
	port: PortClient,
	spec: FactorySpec,
	claudeConfig: ClaudeConfigRequired,
	explicitInstallationId: string | undefined,
): Promise<ClaudeInstallPlan | undefined> => {
	if (!needsClaudeTooling(spec)) {
		return undefined;
	}
	const anthropicPlan = await planAnthropic(createAnthropicClient(claudeConfig.anthropicApiKey), spec, claudeConfig.portMcpUrl);
	const installation = await resolveClaudeInstallation(
		port,
		explicitInstallationId ?? spec.integration.installation_id,
	);
	return { anthropicPlan, ...installation };
};

export const claudeInstallErrors = (plan: ClaudeInstallPlan | undefined): string[] => {
	if (plan === undefined || !plan.actionsProcessingOff) {
		return [];
	}
	return [claudeActionsDisabledMessage(plan.installationId)];
};

export const applyClaudeTooling = async (
	port: PortClient,
	claudeConfig: ClaudeConfigRequired,
	plan: ClaudeInstallPlan,
): Promise<IdLookup> => {
	console.log('\nAnthropic:');
	const ids = await applyAnthropic(createAnthropicClient(claudeConfig.anthropicApiKey), plan.anthropicPlan);
	if (plan.needsInstall) {
		await installClaudeIntegration(
			port,
			plan.installationId,
			claudeConfig.anthropicApiKey,
			claudeConfig.githubToken,
		);
		await waitForClaudeIntegration(port, plan.installationId);
	}
	return ids;
};

export const waitForClaudeAgentsOnLine = async (port: PortClient, plan: ClaudeInstallPlan, line: LinePayload) => {
	const agentIds = lineAgentIds(line);
	if (agentIds.length > 0) {
		await waitForAgents(port, plan.installationId, agentIds);
	}
};

export const anthropicPlanOrEmpty = (claude: ClaudeInstallPlan | undefined): AnthropicPlan =>
	claude?.anthropicPlan ?? emptyAnthropicPlan();

export const claudeInstallationId = (claude: ClaudeInstallPlan | undefined): string =>
	claude?.installationId ?? '';