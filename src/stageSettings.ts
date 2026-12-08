import type { StageSpec } from './spec.ts';

export const stageInstallationId = (settings: Record<string, unknown> | undefined): string | undefined => {
	const id = settings?.installation_id;
	return typeof id === 'string' && id.length > 0 ? id : undefined;
};

export const hasExecutionIdentity = (settings: Record<string, unknown> | undefined): boolean => {
	const identity = settings?.execution_identity;
	if (typeof identity !== 'object' || identity === null) {
		return false;
	}
	const record = identity as Record<string, unknown>;
	return typeof record.type === 'string' && typeof record.identifier === 'string' && record.identifier.length > 0;
};

/** Last explicit stage installation_id, else the only org installation when unambiguous. */
export const resolveInstallationId = (stages: StageSpec[], installedIds: string[]): string | undefined => {
	let named: string | undefined;
	for (const stage of stages) {
		const id = stageInstallationId(stage.executor_settings);
		if (id !== undefined) {
			named = id;
		}
	}
	return named ?? (installedIds.length === 1 ? installedIds[0] : undefined);
};