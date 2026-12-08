import { z } from 'zod';

import type { PortClient } from '../port/client.ts';

const SOFTWARE_FACTORY_FLAG = 'SOFTWARE_FACTORY';
const LINE_BLUEPRINT = '_factory_line';
const WORK_ITEM_BLUEPRINT = '_factory_work_item';
export const FACTORY_BLUEPRINTS = [
	LINE_BLUEPRINT,
	'_factory_stage',
	WORK_ITEM_BLUEPRINT,
	'_factory_artifact',
	'_factory_stage_run',
] as const;

export type Preflight = {
	flagEnabled: boolean;
	missingBlueprints: string[];
	lineExists: boolean;
};

const WorkItemBlueprintSchema = z.object({
	blueprint: z.object({
		schema: z.object({ properties: z.object({ state: z.looseObject({ default: z.unknown().optional() }) }) }),
	}),
});

/** Whether integrations can file work items: the work item's state defaults to queued. */
export const integrationFiling = async (port: PortClient): Promise<boolean> => {
	const { status, body } = await port.request('GET', `/v1/blueprints/${WORK_ITEM_BLUEPRINT}`, { allow: [404] });
	const parsed = WorkItemBlueprintSchema.safeParse(body);
	return status !== 404 && parsed.success && parsed.data.blueprint.schema.properties.state.default === 'queued';
};

const exists = async (port: PortClient, path: string) =>
	(await port.request('GET', path, { allow: [404] })).status !== 404;

/** Reads only the organization and blueprints APIs without creating managed workflows. */
export const preflight = async (port: PortClient, lineIdentifier?: string): Promise<Preflight> => {
	const { body } = await port.request('GET', '/v1/organization');
	const org = z.object({ organization: z.object({ featureFlags: z.array(z.string()).nullish() }) }).safeParse(body);
	const flagEnabled = org.success && (org.data.organization.featureFlags ?? []).includes(SOFTWARE_FACTORY_FLAG);

	const missingBlueprints: string[] = [];
	for (const blueprint of FACTORY_BLUEPRINTS) {
		if (!(await exists(port, `/v1/blueprints/${blueprint}`))) {
			missingBlueprints.push(blueprint);
		}
	}

	const lineExists =
		lineIdentifier !== undefined &&
		!missingBlueprints.includes(LINE_BLUEPRINT) &&
		(await exists(port, `/v1/blueprints/${LINE_BLUEPRINT}/entities/${encodeURIComponent(lineIdentifier)}`));

	return { flagEnabled, missingBlueprints, lineExists };
};

export const INTEGRATION_FILING_MISSING_MESSAGE =
	"Integrations can't file work items in this org yet: _factory_work_item.state has no queued default. " +
	'An org admin should re-run POST /v1/blueprints/system/software-factory to add it. ' +
	'If it is still missing after that, contact Port support.';

export const FLAG_MISSING_MESSAGE = `The org doesn't have the ${SOFTWARE_FACTORY_FLAG} feature flag. Contact Port support to enable it.`;

export const blueprintsMissingMessage = (missing: string[]) =>
	`The org is missing the software factory blueprints ${missing.join(', ')}. ` +
	'An org admin enables them with POST /v1/blueprints/system/software-factory.';
