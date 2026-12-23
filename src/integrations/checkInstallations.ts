import type { PortClient } from '../port/client.ts';
import type { StageSpec } from '../spec.ts';
import { stageInstallationId } from '../stageSettings.ts';
import { listInstallations } from './list.ts';

export type ExecutorInstallationCheck = {
	executor: string;
	integrationType: string;
	integrationLabel: string;
};

/** Ensures managed-agent stages can resolve an installed Ocean integration with actions processing enabled. */
export const checkExecutorInstallations = async (
	port: PortClient,
	stages: StageSpec[],
	options: ExecutorInstallationCheck,
): Promise<string[]> => {
	if (stages.length === 0) {
		return [];
	}

	const installed = await listInstallations(port, options.integrationType);
	const byId = new Map(installed.map((integration) => [integration.installationId, integration]));
	const ids = [...byId.keys()];

	if (installed.length === 0) {
		return [
			`The line has ${options.executor} stage(s) but the org has no ${options.integrationLabel} integration ` +
				`(${options.integrationType}). Install it in Port from the data sources page first.`,
		];
	}

	const errors: string[] = [];
	const usedIds = new Set<string>();

	for (const stage of stages) {
		const named = stageInstallationId(stage.executor_settings);
		if (named !== undefined) {
			if (!byId.has(named)) {
				errors.push(
					`Stage "${stage.identifier}" names ${options.integrationLabel} installation "${named}", ` +
						`which is not installed (${ids.join(', ')}).`,
				);
			} else {
				usedIds.add(named);
			}
		} else if (ids.length > 1) {
			errors.push(
				`Stage "${stage.identifier}" is ${options.executor} and omits executor_settings.installation_id, ` +
					`but the org has several ${options.integrationLabel} integrations (${ids.join(', ')}). ` +
					'Set executor_settings.installation_id to choose one.',
			);
		} else if (ids[0] !== undefined) {
			usedIds.add(ids[0]);
		}
	}

	for (const installationId of usedIds) {
		if (byId.get(installationId)?.actionsProcessingEnabled === false) {
			errors.push(
				`The ${options.integrationLabel} integration "${installationId}" has actions processing turned off, ` +
					`so ${options.executor} stages would stay queued. ` +
					'Turn on "Actions processing" in its settings in Port, then restart the Ocean integration.',
			);
		}
	}

	return errors;
};
