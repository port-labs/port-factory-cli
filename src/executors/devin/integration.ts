import type { PortClient } from '../../port/client.ts';
import type { FactorySpec } from '../../spec.ts';
import { devinStages } from './stages.ts';
import { type Integration, listInstallations } from '../../integrations/list.ts';
import { resolveInstallationId, stageInstallationId } from '../../stageSettings.ts';

const DEVIN_INTEGRATION_TYPE = 'devin';

/** Ensures Devin stages can resolve an installed Ocean integration with actions on. */
export const checkDevinInstallations = async (port: PortClient, spec: FactorySpec): Promise<string[]> => {
	const stages = devinStages(spec);
	if (stages.length === 0) {
		return [];
	}

	const installed = await listInstallations(port, DEVIN_INTEGRATION_TYPE);
	const ids = new Set(installed.map((integration) => integration.installationId));
	const errors: string[] = [];

	if (installed.length === 0) {
		return [
			'The line has devin_managed_agent stage(s) but the org has no Devin integration. ' +
				'Install the Ocean Devin integration in Port from the data sources page (e.g. installation id "devin").',
		];
	}

	for (const stage of stages) {
		const named = stageInstallationId(stage.executor_settings);
		if (named !== undefined && !ids.has(named)) {
			errors.push(
				`Stage "${stage.identifier}" names Devin installation "${named}", which is not installed ` +
					`(${[...ids].join(', ')}).`,
			);
		}
	}

	const actionsOff = (integration: Integration) => integration.actionsProcessingEnabled === false;
	const resolved = resolveInstallationId(
		stages,
		installed.map((integration) => integration.installationId),
	);
	if (resolved !== undefined) {
		const match = installed.find((integration) => integration.installationId === resolved);
		if (match && actionsOff(match)) {
			errors.push(devinActionsDisabledMessage(resolved));
		}
	}

	return errors;
};

const devinActionsDisabledMessage = (installationId: string) =>
	`The Devin integration "${installationId}" has actions processing turned off, so Devin stages would stay queued. ` +
	'Turn on "Actions processing" in its settings in Port, then restart the Ocean integration.';