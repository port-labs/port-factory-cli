import { z } from 'zod';

import { type Integration, listInstallations } from '../integrations/list.ts';
import type { PortClient } from '../port/client.ts';
import type { FactorySpec, GithubIntake, Intake, JiraIntake } from '../spec.ts';

const JIRA_INTEGRATION_TYPE = 'jira';
const GITHUB_INTEGRATION_TYPE = 'github-ocean';
const WORK_ITEM_BLUEPRINT = '"_factory_work_item"';

/**
 * Jira's v3 API returns a description as rich text (ADF), and a markdown property refuses an object, which would fail
 * the whole create. A string passes through, and ADF becomes its text, one paragraph per top-level block.
 */
const JIRA_DESCRIPTION_JQ =
	'.fields.description | if type == "string" then . ' +
	'elif type == "object" then ([.content[]? | [.. | objects | select(.type == "text") | .text] | join("")] | join("\\n\\n")) ' +
	'else null end';

/**
 * The link to the issue, built from the host of `.self`. That is the Jira site only when the integration talks to the
 * site directly. Through the Atlassian gateway `.self` starts with api.atlassian.com, so such an integration sets
 * `source_url` on the intake to name the site.
 */
const JIRA_SOURCE_URL_JQ = '(.self | split("/") | .[:3] | join("/")) + "/browse/" + .key';

/** GitHub's REST `/issues` endpoint returns pull requests as well (with a non-null `.pull_request` object). */
const GITHUB_EXCLUDE_PRS_JQ = '.pull_request == null';

export type Resource = Record<string, unknown>;

const assertNever = (value: never): never => {
	throw new Error(`Unexpected intake type: ${JSON.stringify(value)}`);
};

/**
 * The `issue` resource that files Jira issues as work items on the line. It leaves out `state` (the blueprint defaults
 * it to queued), and `team` and `assignee`, which a resync would otherwise reset after triage set them.
 */
export const buildJiraResource = (intake: JiraIntake, lineIdentifier: string): Resource => ({
	kind: 'issue',
	selector: { query: intake.query, ...(intake.jql !== undefined && { jql: intake.jql }) },
	// Closing a ticket must not remove the work item that runs for it.
	enableDelete: false,
	port: {
		entity: {
			mappings: {
				identifier: '"jira-" + .key',
				title: intake.title ?? '.fields.summary',
				blueprint: WORK_ITEM_BLUEPRINT,
				properties: {
					description: intake.description ?? JIRA_DESCRIPTION_JQ,
					source_system: '"jira"',
					source_id: '.key',
					source_url: intake.source_url ?? JIRA_SOURCE_URL_JQ,
				},
				relations: {
					factory_line: JSON.stringify(lineIdentifier),
					// A search never creates a user, and the integration may create missing related entities.
					requested_by: {
						combinator: '"and"',
						rules: [{ property: '"$identifier"', operator: '"="', value: '.fields.reporter.emailAddress // ""' }],
					},
				},
			},
		},
	},
});

const githubIssueQuery = (query: string): string =>
	query.trim() === 'true' ? GITHUB_EXCLUDE_PRS_JQ : `(${GITHUB_EXCLUDE_PRS_JQ}) and (${query})`;

/**
 * The `issue` resource that files GitHub issues (via the `github-ocean` integration) as work items on the line.
 * Excludes pull requests returned by GitHub's `/issues` endpoint and leaves out `state`, `team`, and `assignee`.
 */
export const buildGithubResource = (intake: GithubIntake, lineIdentifier: string): Resource => ({
	kind: 'issue',
	selector: {
		query: githubIssueQuery(intake.query),
		...(intake.state !== undefined && { state: intake.state }),
		...(intake.labels !== undefined && { labels: intake.labels }),
		...(intake.repo_search !== undefined && { repoSearch: { query: intake.repo_search } }),
	},
	// Closing an issue must not remove the work item that runs for it.
	enableDelete: false,
	port: {
		entity: {
			mappings: {
				identifier: '"github-" + .__organization + "-" + .__repository + "-" + (.number | tostring)',
				title: intake.title ?? '.title',
				blueprint: WORK_ITEM_BLUEPRINT,
				properties: {
					description: intake.description ?? '(.body // "")',
					source_system: '"github"',
					source_id: '.__organization + "/" + .__repository + "#" + (.number | tostring)',
					source_url: intake.source_url ?? '.html_url',
				},
				relations: {
					factory_line: JSON.stringify(lineIdentifier),
				},
			},
		},
	},
});

const intakeMeta = (
	intake: Intake,
	lineIdentifier: string,
): { integrationType: string; label: string; query: string; resource: Resource } => {
	switch (intake.type) {
		case 'jira':
			return {
				integrationType: JIRA_INTEGRATION_TYPE,
				label: 'Jira',
				query: intake.query,
				resource: buildJiraResource(intake, lineIdentifier),
			};
		case 'github':
			return {
				integrationType: GITHUB_INTEGRATION_TYPE,
				label: 'GitHub',
				query: githubIssueQuery(intake.query),
				resource: buildGithubResource(intake, lineIdentifier),
			};
		default:
			return assertNever(intake);
	}
};

const ResourceSchema = z.looseObject({
	kind: z.string().optional(),
	port: z
		.looseObject({
			entity: z
				.looseObject({
					mappings: z
						.looseObject({
							blueprint: z.string().optional(),
							relations: z.looseObject({ factory_line: z.unknown().optional() }).optional(),
						})
						.optional(),
				})
				.optional(),
		})
		.optional(),
});

/** The line a resource files work items on: a jq string literal, `null` for any other jq, `undefined` for no intake. */
const filedLine = (resource: unknown): string | null | undefined => {
	const parsed = ResourceSchema.safeParse(resource);
	const mappings = parsed.success ? parsed.data.port?.entity?.mappings : undefined;
	if (!parsed.success || parsed.data.kind !== 'issue' || mappings?.blueprint !== WORK_ITEM_BLUEPRINT) {
		return undefined;
	}
	const line = mappings.relations?.factory_line;
	if (typeof line !== 'string') {
		return null;
	}
	const literal = z.string().safeParse(safeJson(line));
	return literal.success ? literal.data : null;
};

const safeJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

const ConfigSchema = z.looseObject({ resources: z.array(z.unknown()).default([]) });

export type IntakePlan = {
	type: Intake['type'];
	label: string;
	installationId: string;
	action: 'add' | 'update';
	query: string;
	resource: Resource;
	config: z.infer<typeof ConfigSchema>;
};

const chooseInstallation = (installed: string[], explicit: string | undefined, label: string): string => {
	if (explicit) {
		if (!installed.includes(explicit)) {
			throw new Error(`intake: the org has no ${label} integration "${explicit}"`);
		}
		return explicit;
	}
	const [only, ...others] = installed;
	if (only === undefined) {
		throw new Error(`intake: the org has no ${label} integration. Install it from the data sources page first.`);
	}
	if (others.length > 0) {
		throw new Error(
			`intake: the org has several ${label} integrations (${installed.join(', ')}). Choose one with installation_id.`,
		);
	}
	return only;
};

/** Reads only: which integration each intake entry changes, and whether its resource is new. */
export const planIntake = async (
	port: PortClient,
	spec: FactorySpec,
): Promise<{ plans: IntakePlan[]; warnings: string[] }> => {
	if (spec.intake.length === 0) {
		return { plans: [], warnings: [] };
	}
	if (!spec.line) {
		throw new Error('intake requires line');
	}
	const lineIdentifier = spec.line.identifier;
	const byType = new Map<string, Integration[]>();
	const plans: IntakePlan[] = [];
	const warnings: string[] = [];

	for (const intake of spec.intake) {
		const meta = intakeMeta(intake, lineIdentifier);
		let installations = byType.get(meta.integrationType);
		if (installations === undefined) {
			installations = await listInstallations(port, meta.integrationType);
			byType.set(meta.integrationType, installations);
		}
		const ids = installations.map((installation) => installation.installationId);
		const installationId = chooseInstallation(ids, intake.installation_id, meta.label);
		const installation = installations.find((candidate) => candidate.installationId === installationId);
		const config = ConfigSchema.safeParse(installation?.config ?? {});
		if (!config.success) {
			throw new Error(`intake: the config of ${meta.label} integration "${installationId}" has no resources list`);
		}
		const lines = config.data.resources.map(filedLine);
		if (lines.includes(null)) {
			warnings.push(
				`${meta.label} integration ${installationId} has a work item resource that picks the line with jq. It files issues too, ` +
					'so remove it from the mapping if this line should be the only one to get them.',
			);
		}
		plans.push({
			type: intake.type,
			label: meta.label,
			installationId,
			action: lines.includes(lineIdentifier) ? 'update' : 'add',
			query: meta.query,
			resource: meta.resource,
			config: config.data,
		});
	}
	return { plans, warnings };
};

/** Replaces or appends the line's resource and leaves the integration's other resources as they are. */
export const applyIntake = async (port: PortClient, plans: IntakePlan[], lineIdentifier: string): Promise<void> => {
	for (const plan of plans) {
		const resources =
			plan.action === 'update'
				? plan.config.resources.map((resource) => (filedLine(resource) === lineIdentifier ? plan.resource : resource))
				: [...plan.config.resources, plan.resource];
		const config = { ...plan.config, resources };
		await port.request('PATCH', `/v1/integration/${encodeURIComponent(plan.installationId)}`, { body: { config } });
		console.log(`  ${plan.action === 'add' ? 'added' : 'updated'} the intake of ${plan.label} integration ${plan.installationId}`);
	}
};
