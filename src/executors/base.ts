import type { PortClient } from '../port/client.ts';
import type { FactorySpec, IdLookup, StageSpec } from '../spec.ts';

export type ExecutorPreflightContext = {
	port: PortClient;
	spec: FactorySpec;
	portMcpUrl: string;
};

export type PreflightResult = { errors: string[]; warnings: string[] };

/** Registry contract; each executor exports one or more singletons from `executors/<name>/handler.ts`. */
export abstract class ExecutorHandler {
	/** Line stage `executor` value when this handler maps to a managed agent. */
	abstract readonly executorId: string | undefined;

	/** CLI `validate-*` command name when this handler owns standalone preflight. */
	readonly validateCommand?: string;

	/** Key in `executors/mergeConfig.ts` → `executors/<name>/config.ts`. */
	readonly configExtensionId?: string;

	abstract active(spec: FactorySpec): boolean;

	/** Build the Port line API stage object from YAML (undefined = leave stage as-is). */
	buildLineStage(
		_stage: StageSpec,
		_spec: FactorySpec,
		_ids: IdLookup,
		_installationId: string,
	): StageSpec | undefined {
		return undefined;
	}

	/** Static factory YAML checks for this executor (no Port/API calls). */
	validateSpec(_spec: FactorySpec): string[] {
		return [];
	}

	/**
	 * Live checks before install or a dedicated `validate-*` CLI command (Port/org APIs).
	 * Called from `runExecutorPreflight` for every active handler on `install` / `--dry-run`,
	 * and from `runValidateCommandPreflight` when a handler declares `validateCommand`.
	 */
	async preflight(_ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		return { errors: [], warnings: [] };
	}

	/** Preflight for a handler's `validate-*` CLI command; defaults to `preflight`. */
	async validateCommandPreflight(ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		return this.preflight(ctx);
	}
}