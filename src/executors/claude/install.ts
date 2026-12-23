import {
	type AnthropicPlan,
	anthropicWriteActions,
	applyAnthropic,
	createAnthropicClient,
	planAnthropic,
	planAnthropicFromPort,
} from '../../anthropic/agents.ts';
import { type Config } from '../../config.ts';
import { loadConfig } from '../loadConfig.ts';
import type { PortClient } from '../../port/client.ts';
import type { FactorySpec, IdLookup } from '../../spec.ts';
import { knownIdsFromAnthropic, type LinePayload, lineAgentIds } from '../../steps/createLine.ts';
import { waitForAgents } from '../../steps/waitForAgents.ts';
import {
	claudeActionsDisabledMessage,
	installClaudeIntegration,
	resolveClaudeInstallation,
	waitForClaudeIntegration,
} from './integration.ts';
import { needsClaudeTooling } from './stages.ts';

const emptyAnthropicPlan = (): AnthropicPlan => ({ environments: [], agents: [], warnings: [] });

/**
 * Loads Port config plus optional Claude credentials for install. ANTHROPIC_API_KEY is only needed
 * when applying writes to Anthropic (creating/updating agents or environments, or installing the Claude integration).
 */
export const loadInstallConfig = (spec: FactorySpec): Config =>
	needsClaudeTooling(spec) ? loadConfig({ executors: [], requireExtensions: false }) : loadConfig({ spec });

export type ClaudeInstallPlan = {
	anthropicPlan: AnthropicPlan;
	installationId: string;
	needsInstall: boolean;
	actionsProcessingOff: boolean;
};

export const planClaudeInstall = async (
	port: PortClient,
	spec: FactorySpec,
	config: Config,
	explicitInstallationId: string | undefined,
): Promise<ClaudeInstallPlan | undefined> => {
	if (!needsClaudeTooling(spec)) {
		return undefined;
	}
	const anthropicPlan = config.anthropicApiKey
		? await planAnthropic(createAnthropicClient(config.anthropicApiKey), spec, config.portMcpUrl)
		: await planAnthropicFromPort(port, spec, config.portMcpUrl);
	const installation = await resolveClaudeInstallation(
		port,
		explicitInstallationId ?? spec.integration.installation_id,
	);
	return { anthropicPlan, ...installation };
};

export const claudeInstallErrors = (
	plan: ClaudeInstallPlan | undefined,
	anthropicApiKey: string | undefined,
	dryRun: boolean,
): string[] => {
	if (plan === undefined) {
		return [];
	}
	const errors: string[] = [];
	if (plan.actionsProcessingOff) {
		errors.push(claudeActionsDisabledMessage(plan.installationId));
	}
	if (!dryRun && !anthropicApiKey) {
		const writes = anthropicWriteActions(plan.anthropicPlan);
		if (plan.needsInstall) {
			writes.push(`Claude integration "${plan.installationId}" (install)`);
		}
		if (writes.length > 0) {
			errors.push(
				`ANTHROPIC_API_KEY is required to apply Anthropic changes: ${writes.join(', ')}. ` +
					`Set ANTHROPIC_API_KEY or run with --dry-run to preview using Port's synced catalog.`,
			);
		}
	}
	return errors;
};

export const applyClaudeTooling = async (
	port: PortClient,
	config: Config,
	plan: ClaudeInstallPlan,
): Promise<IdLookup> => {
	if (!config.anthropicApiKey) {
		return knownIdsFromAnthropic(plan.anthropicPlan);
	}
	console.log('\nAnthropic:');
	const ids = await applyAnthropic(createAnthropicClient(config.anthropicApiKey), plan.anthropicPlan);
	if (plan.needsInstall) {
		await installClaudeIntegration(port, plan.installationId, config.anthropicApiKey, config.githubToken);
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