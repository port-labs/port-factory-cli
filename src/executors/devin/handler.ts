import type { FactorySpec } from '../../spec.ts';
import { ExecutorHandler, type ExecutorPreflightContext, type PreflightResult } from '../base.ts';
import { checkDevinInstallations } from './integration.ts';
import { checkDevinPortMcp, needsDevinPortMcpValidation } from './portMcp.ts';
import { DEVIN_EXECUTOR } from './executorId.ts';
import { devinStages } from './stages.ts';
import { DEVIN_CONFIG_EXTENSION_ID } from './config.ts';
import { validateDevinSpec } from './validate.ts';

class DevinExecutorHandler extends ExecutorHandler {
	readonly executorId = DEVIN_EXECUTOR;
	readonly configExtensionId = DEVIN_CONFIG_EXTENSION_ID;
	override readonly validateCommand = 'devin-port-mcp';

	active(spec: FactorySpec): boolean {
		return needsDevinPortMcpValidation(spec);
	}

	override validateSpec(spec: FactorySpec): string[] {
		return validateDevinSpec(spec);
	}

	override async preflight(ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		const errors: string[] = [];
		const warnings: string[] = [];
		if (devinStages(ctx.spec).length > 0) {
			errors.push(...(await checkDevinInstallations(ctx.port, ctx.spec)));
		}
		const mcp = await checkDevinPortMcp(ctx.spec, ctx.portMcpUrl, ctx.port);
		errors.push(...mcp.errors);
		warnings.push(...mcp.warnings);
		return { errors, warnings };
	}

	/** `validate-devin-port-mcp` checks Devin Customize only (no Port integration install path). */
	override async validateCommandPreflight(ctx: ExecutorPreflightContext): Promise<PreflightResult> {
		return checkDevinPortMcp(ctx.spec, ctx.portMcpUrl, ctx.port);
	}
}

export const DEVIN_EXECUTOR_HANDLER = new DevinExecutorHandler();