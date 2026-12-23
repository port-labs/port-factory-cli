import { readFileSync } from 'node:fs';

import { Command } from 'commander';

import { type AnthropicPlan, createAnthropicClient } from './anthropic/agents.ts';
import { loadPortConfig } from './config.ts';
import { loadConfig } from './executors/loadConfig.ts';
import { requireClaudeConfig } from './executors/claude/config.ts';
import { applyBlueprints, type BlueprintPlan, blueprintErrors, planBlueprints } from './steps/blueprints.ts';
import { applyGithubMcp, type GithubMcpPlan, githubMcpErrors, planGithubMcp } from './steps/githubMcp.ts';
import {
	anthropicPlanOrEmpty,
	applyClaudeTooling,
	claudeInstallErrors,
	claudeInstallationId,
	loadInstallConfig,
	planClaudeInstall,
	waitForClaudeAgentsOnLine,
} from './executors/claude/install.ts';
import { runExecutorPreflight, runValidateCommandPreflight, validateCommandActive } from './executors.ts';
import { PortClient } from './port/client.ts';
import { type FactorySpec, isSharedOnly, loadSpec } from './spec.ts';
import { buildLine, knownIdsFromAnthropic, missingWorkflows, upsertLine } from './steps/createLine.ts';
import type { IdLookup } from './spec.ts';
import { deleteLine } from './steps/deleteLine.ts';
import { applyIntake, type IntakePlan, planIntake } from './steps/intake.ts';
import {
	blueprintsMissingMessage,
	FLAG_MISSING_MESSAGE,
	INTEGRATION_FILING_MISSING_MESSAGE,
	integrationFiling,
	type Preflight,
	preflight,
} from './steps/preflight.ts';
import { applyPermissions, type PermissionsPlan, planPermissions, settlePermissions } from './steps/permissions.ts';
import { applyServiceAccounts, planServiceAccounts, type ServiceAccountPlan } from './steps/serviceAccounts.ts';
import { templateLine, writeTemplate } from './steps/templateLine.ts';
import { applySkills, loadSkill, planSkills } from './steps/skills.ts';
import { checkSkills } from './steps/validateSkills.ts';
import { applyWorkflows, planWorkflows, type WorkflowPlan } from './steps/workflows.ts';

const printPlan = (
	spec: FactorySpec,
	plan: AnthropicPlan,
	blueprints: BlueprintPlan[],
	workflows: WorkflowPlan[],
	permissions: PermissionsPlan[],
	intake: IntakePlan[],
	accounts: ServiceAccountPlan[],
	githubMcp: GithubMcpPlan | undefined,
	checks: Preflight,
	lineIdentifier: string | undefined,
	installationId: string | undefined,
	install: boolean,
	warnings: string[],
) => {
	console.log('Plan:');
	console.log(`  feature flag SOFTWARE_FACTORY: ${checks.flagEnabled ? 'enabled' : 'MISSING'}`);
	console.log(
		`  factory blueprints: ${
			checks.missingBlueprints.length === 0 ? 'present' : `MISSING ${checks.missingBlueprints.join(', ')}`
		}`,
	);
	for (const environment of plan.environments) {
		console.log(`  environment ${environment.name}: ${environment.action}${environment.id ? ` (${environment.id})` : ''}`);
	}
	for (const agent of plan.agents) {
		const skills = spec.agents[agent.name]?.skills ?? [];
		console.log(
			`  agent ${agent.name}: ${agent.action}${agent.id ? ` (${agent.id})` : ''}${
				skills.length > 0 ? `, skills: ${skills.join(', ')}` : ''
			}`,
		);
	}
	for (const blueprint of blueprints) {
		console.log(
			`  blueprint ${blueprint.identifier}: ${blueprint.action}${
				blueprint.removes.length > 0 ? ` (would delete ${blueprint.removes.join(', ')})` : ''
			}`,
		);
	}
	for (const workflow of workflows) {
		console.log(`  workflow ${workflow.identifier}: ${workflow.action}`);
	}
	for (const permission of permissions) {
		console.log(
			`  permissions ${permission.blueprint}: ${permission.action}${
				permission.changed.length > 0 ? ` (${permission.changed.join(', ')})` : ''
			}`,
		);
	}
	for (const account of accounts) {
		console.log(
			`  service account ${account.identifier}: ${account.action}${account.action === 'create' ? ` (${account.role})` : ''}`,
		);
	}
	if (githubMcp) {
		console.log(
			githubMcp.entity
				? `  MCP server ${githubMcp.identifier}: ${githubMcp.action}, token from ${spec.github?.token_secret}`
				: `  MCP server ${githubMcp.identifier}: ${githubMcp.action === 'use' ? 'use the shared one' : 'MISSING (a shared file installs it)'}`,
		);
		const created = new Set(accounts.filter((account) => account.action === 'create').map((account) => account.identifier));
		for (const account of githubMcp.accounts) {
			console.log(
				`  connect ${account} to ${githubMcp.identifier}${created.has(account) ? '' : ' (rotates its client credentials)'}`,
			);
		}
	}
	if (spec.github && spec.line) {
		console.log(`  git token for mounted repos: ${spec.github.token_secret}, read on every try`);
	}
	if (installationId !== undefined) {
		console.log(`  integration ${installationId}: ${install ? 'install' : 'use-existing'}`);
	}
	if (lineIdentifier !== undefined) {
		console.log(`  line ${lineIdentifier}: ${checks.lineExists ? 'update' : 'create'}`);
	}
	for (const plan of intake) {
		console.log(`  intake ${plan.type} (${plan.installationId}): ${plan.action}, query: ${plan.query}`);
	}
	for (const warning of warnings) {
		console.warn(`  warning: ${warning}`);
	}
};

const install = async (file: string, options: { dryRun: boolean; installationId?: string }) => {
	const { dryRun } = options;
	const spec = await loadSpec(file);
	const sharedOnly = isSharedOnly(spec);
	const { config, claudeConfig } = loadInstallConfig(spec);
	const port = new PortClient(config.portApiUrl, config.portClientId, config.portClientSecret);

	const checks = await preflight(port, spec.line?.identifier);
	const workflows = await planWorkflows(port, spec, config.portApiUrl);
	const blueprints = await planBlueprints(port, spec);
	const executorChecks = await runExecutorPreflight(port, spec, config.portMcpUrl);

	if (sharedOnly) {
		const creating = new Set(blueprints.filter((plan) => plan.action === 'create').map((plan) => plan.identifier));
		const permissions = checks.missingBlueprints.length === 0 ? await planPermissions(port, spec, creating) : [];
		const sharedGithubMcp = await planGithubMcp(port, spec);
		printPlan(
			spec,
			{ environments: [], agents: [], warnings: [] },
			blueprints,
			workflows,
			permissions,
			[],
			[],
			sharedGithubMcp,
			checks,
			undefined,
			undefined,
			false,
			[],
		);
		const errors = [
			...(checks.flagEnabled ? [] : [FLAG_MISSING_MESSAGE]),
			...(checks.missingBlueprints.length === 0 ? [] : [blueprintsMissingMessage(checks.missingBlueprints)]),
			...blueprintErrors(blueprints),
			...executorChecks.errors,
		];
		if (errors.length > 0) {
			throw new Error(errors.join('\n'));
		}
		if (dryRun) {
			console.log('\nDry run: nothing was changed.');
			return;
		}
		console.log('\nPort:');
		await applyBlueprints(port, blueprints);
		await applyWorkflows(port, workflows);
		const updatedPermissions = await applyPermissions(port, await settlePermissions(port, spec, permissions));
		if (sharedGithubMcp) {
			// No service accounts here: each line connects its own to the shared server when it installs.
			await applyGithubMcp(port, config.portApiUrl, sharedGithubMcp, new Map());
		}
		console.log(
			`\nDone: ${blueprints.length} shared blueprint(s), ${workflows.length} shared workflow(s), permissions of ${updatedPermissions} blueprint(s) updated${sharedGithubMcp ? `, MCP server ${sharedGithubMcp.identifier} ${sharedGithubMcp.action === 'create' ? 'created' : 'updated'}` : ''}.`,
		);
		return;
	}

	if (!spec.line) {
		throw new Error('install: expected line after shared-only check');
	}
	const lineSpec = spec.line;

	const claudeInstall =
		claudeConfig !== undefined
			? await planClaudeInstall(port, spec, claudeConfig, options.installationId ?? spec.integration.installation_id)
			: undefined;
	const anthropicPlan = anthropicPlanOrEmpty(claudeInstall);

	const intake = await planIntake(port, spec);
	const skills = await checkSkills(port, spec);
	const accounts = await planServiceAccounts(port, spec);
	const githubMcp = await planGithubMcp(port, spec);
	const warnings = [
		...anthropicPlan.warnings,
		...skills.warnings,
		...intake.warnings,
		...(await missingWorkflows(port, spec)),
		...executorChecks.warnings,
		...(dryRun ? githubMcpErrors(githubMcp) : []),
	];
	printPlan(
		spec,
		anthropicPlan,
		[],
		workflows,
		[],
		intake.plans,
		accounts.plans,
		githubMcp,
		checks,
		lineSpec.identifier,
		claudeInstall?.installationId,
		claudeInstall?.needsInstall ?? false,
		warnings,
	);

	const errors = [
		...(checks.flagEnabled ? [] : [FLAG_MISSING_MESSAGE]),
		...(checks.missingBlueprints.length === 0 ? [] : [blueprintsMissingMessage(checks.missingBlueprints)]),
		...(intake.plans.length > 0 && checks.missingBlueprints.length === 0 && !(await integrationFiling(port))
			? [INTEGRATION_FILING_MISSING_MESSAGE]
			: []),
		...claudeInstallErrors(claudeInstall),
		...skills.errors,
		...accounts.errors,
		...executorChecks.errors,
		// A dry run only warns: the shared file that installs the server may be in the same change.
		...(dryRun ? [] : githubMcpErrors(githubMcp)),
	];
	if (errors.length > 0) {
		throw new Error(errors.join('\n'));
	}

	if (dryRun) {
		console.log(`\nLine ${lineSpec.identifier}:`);
		console.log(
			JSON.stringify(buildLine(spec, knownIdsFromAnthropic(anthropicPlan), claudeInstallationId(claudeInstall)), null, 2),
		);
		for (const intakePlan of intake.plans) {
			console.log(`\nIntake resource for ${intakePlan.label} integration ${intakePlan.installationId}:`);
			console.log(JSON.stringify(intakePlan.resource, null, 2));
		}
		console.log('\nDry run: nothing was changed.');
		return;
	}

	let ids: IdLookup = { agents: new Map(), environments: new Map() };
	if (claudeConfig !== undefined && claudeInstall !== undefined) {
		ids = await applyClaudeTooling(port, claudeConfig, claudeInstall);
	}

	console.log('\nPort:');
	await applyWorkflows(port, workflows);
	// Before the line: Port checks that every execution identity exists when the line is saved.
	const credentials = await applyServiceAccounts(port, accounts.plans);
	if (githubMcp) {
		await applyGithubMcp(port, config.portApiUrl, githubMcp, credentials);
	}
	const line = buildLine(spec, ids, claudeInstallationId(claudeInstall));
	if (claudeInstall !== undefined) {
		await waitForClaudeAgentsOnLine(port, claudeInstall, line);
	}
	const result = await upsertLine(port, line);
	await applyIntake(port, intake.plans, lineSpec.identifier);

	console.log(`\nDone: line "${lineSpec.identifier}" ${result} with ${line.stages.length} stage(s).`);
};

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	version: string;
};

const program = new Command()
	.name('factory-cli')
	.version(version)
	.description('Install and manage Port Software Factory lines');

program
	.command('install')
	.description('Create the agents, install the Claude integration and create the factory line described in a YAML file')
	.argument('<file>', 'factory YAML file')
	.option('--dry-run', 'show what would change without writing anything', false)
	.option(
		'--installation-id <id>',
		'Claude integration to use, installed when the org lacks it (overrides integration.installation_id)',
	)
	.action(install);

const installSkills = async (folders: string[], options: { dryRun: boolean }) => {
	// Read and check every folder before calling Port, so one bad skill doesn't leave a half-published set.
	const skills = folders.map((folder) => loadSkill(folder));
	const config = loadPortConfig();
	const port = new PortClient(config.portApiUrl, config.portClientId, config.portClientSecret);
	const plans = await planSkills(port, skills);

	console.log('Plan:');
	for (const plan of plans) {
		const detail =
			plan.action === 'create'
				? ` (${plan.entity.properties.files.length} resource file(s))`
				: plan.action === 'update'
					? `: ${plan.changed.join(', ')}`
					: '';
		console.log(`  skill ${plan.entity.identifier} (${plan.folder}): ${plan.action}${detail}`);
		if (plan.skipped.length > 0) {
			console.warn(`  warning: ${plan.folder}: frontmatter keys left out (no _ai_skill property): ${plan.skipped.join(', ')}`);
		}
	}
	if (options.dryRun) {
		console.log('\nDry run: nothing was changed.');
		return;
	}
	console.log('\nPort:');
	const written = await applySkills(port, plans);
	console.log(`\nDone: ${written} skill(s) published, ${plans.length - written} unchanged.`);
};

program
	.command('install-skills')
	.description(
		'Publish skill folders (SKILL.md and the files git tracks beside it) to the _ai_skill catalog, where load_skill finds them',
	)
	.argument('<folders...>', 'skill folders, each named like its SKILL.md name')
	.option('--dry-run', 'show what would change without writing anything', false)
	.action(installSkills);

const template = async (lineIdentifier: string, options: { output?: string }) => {
	const config = requireClaudeConfig(loadConfig({ executors: ['claude'] }));
	const anthropic = createAnthropicClient(config.anthropicApiKey);
	const port = new PortClient(config.portApiUrl, config.portClientId, config.portClientSecret);
	const result = await templateLine(port, anthropic, lineIdentifier, config.portMcpUrl);

	for (const warning of result.warnings) {
		console.warn(`warning: ${warning}`);
	}
	console.log(
		`Templated line "${lineIdentifier}" with ${result.agentCount} agent(s) and ${result.environmentCount} environment(s)` +
			(result.installationId ? `, installation ${result.installationId}` : ''),
	);

	if (options.output) {
		await writeTemplate(options.output, result.yaml);
		console.log(`Wrote ${options.output}`);
		return;
	}
	process.stdout.write(result.yaml);
};

const validateDevinPortMcp = async (file: string) => {
	const spec = await loadSpec(file);
	if (!validateCommandActive('devin-port-mcp', spec)) {
		console.log('No Devin stages or enablePortMcp workflow nodes; Port MCP preflight is not required for this file.');
		return;
	}
	const config = loadPortConfig();
	const port = new PortClient(config.portApiUrl, config.portClientId, config.portClientSecret);
	const ctx = { port, spec, portMcpUrl: config.portMcpUrl };
	const result = await runValidateCommandPreflight('devin-port-mcp', ctx);
	if (result === undefined) {
		throw new Error('Unknown validate command (internal error)');
	}
	if (result.errors.length > 0) {
		throw new Error(result.errors.join('\n'));
	}
	console.log(`Devin organization MCP setup matches Port MCP at ${config.portMcpUrl}.`);
	console.log('');
	console.log('Reminder: factory Devin stages still need execution_identity and enablePortMcp on workflow nodes.');
};

program
	.command('validate-devin-port-mcp')
	.description('Preflight Devin Port MCP setup for a factory YAML (same checks as install --dry-run)')
	.argument('<file>', 'factory YAML file')
	.action(validateDevinPortMcp);

program
	.command('template')
	.description(
		'Read a live factory line from Port (and its Claude agents/environments from Anthropic) into an installable YAML file',
	)
	.argument('<line>', 'factory line identifier')
	.option('-o, --output <file>', 'write the YAML to this file instead of stdout')
	.action(template);

const uninstall = async (
	lineIdentifier: string,
	options: { deleteWorkItems: boolean; yes: boolean; dryRun: boolean },
) => {
	if (!options.yes && !options.dryRun) {
		throw new Error(
			`Refusing to delete line "${lineIdentifier}" without --yes. ` +
				`Pass --delete-work-items if the line still has work items (finished ones included). ` +
				`Anthropic agents, environments, vaults and the Claude integration are left as they are.`,
		);
	}
	const config = loadConfig();
	const port = new PortClient(config.portApiUrl, config.portClientId, config.portClientSecret);

	console.log(
		`Uninstall plan for line "${lineIdentifier}":` +
			`\n  DELETE /v1/factory/lines/${lineIdentifier}?delete_work_items=${options.deleteWorkItems}` +
			`\n  (agents, environments, vaults and the Claude integration are not removed)`,
	);
	if (options.dryRun) {
		console.log('\nDry run: nothing was changed.');
		return;
	}

	console.log('\nPort:');
	const result = await deleteLine(port, lineIdentifier, options.deleteWorkItems);
	console.log(
		`\nDone: line "${lineIdentifier}" deleted after ${result.calls} call(s); removed ${result.deletedWorkItems} work item(s).`,
	);
};

program
	.command('uninstall')
	.description(
		'Delete a factory line in Port (and optionally its work items). Does not remove Anthropic agents, environments, vaults or the Claude integration',
	)
	.argument('<line>', 'factory line identifier')
	.option('--delete-work-items', 'also delete the line\'s work items, finished ones included', false)
	.option('--yes', 'actually delete (required unless --dry-run)', false)
	.option('--dry-run', 'show the delete plan without calling Port', false)
	.action(uninstall);

try {
	await program.parseAsync();
} catch (error) {
	console.error(`\nError: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
}