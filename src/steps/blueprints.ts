import { z } from 'zod';

import type { PortClient } from '../port/client.ts';
import type { FactorySpec } from '../spec.ts';

export type BlueprintPlan = {
	identifier: string;
	action: 'create' | 'update';
	/** The properties and relations of the live blueprint that the file leaves out, so an update would delete them. */
	removes: string[];
	body: Record<string, unknown>;
};

const LiveBlueprintSchema = z.object({
	blueprint: z.object({
		schema: z.object({ properties: z.record(z.string(), z.unknown()).default({}) }).optional(),
		relations: z.record(z.string(), z.unknown()).default({}),
	}),
});

const DeclaredSchema = z.object({
	schema: z.object({ properties: z.record(z.string(), z.unknown()).default({}) }).optional(),
	relations: z.record(z.string(), z.unknown()).default({}),
});

const missingKeys = (live: Record<string, unknown>, declared: Record<string, unknown>) =>
	Object.keys(live).filter((key) => !(key in declared));

/**
 * Reads only: whether each blueprint of the file is created or updated. An update replaces the whole blueprint, so a
 * property or relation that the file leaves out would be deleted from the blueprint and from every entity. The plan
 * lists those so the install can refuse them.
 */
export const planBlueprints = async (port: PortClient, spec: FactorySpec): Promise<BlueprintPlan[]> => {
	const plans: BlueprintPlan[] = [];
	for (const [identifier, blueprint] of Object.entries(spec.blueprints)) {
		const body: Record<string, unknown> = { ...blueprint, identifier };
		const { status, body: live } = await port.request('GET', `/v1/blueprints/${encodeURIComponent(identifier)}`, {
			allow: [404],
		});
		if (status === 404) {
			plans.push({ identifier, action: 'create', removes: [], body });
			continue;
		}
		const current = LiveBlueprintSchema.safeParse(live);
		const declared = DeclaredSchema.safeParse(blueprint);
		if (!current.success || !declared.success) {
			throw new Error(`Blueprint ${identifier}: unexpected shape of the blueprint in the file or in Port`);
		}
		const removes = [
			...missingKeys(current.data.blueprint.schema?.properties ?? {}, declared.data.schema?.properties ?? {}).map(
				(key) => `property ${key}`,
			),
			...missingKeys(current.data.blueprint.relations, declared.data.relations).map((key) => `relation ${key}`),
		];
		plans.push({ identifier, action: 'update', removes, body });
	}
	return plans;
};

/** One error per blueprint whose update would delete properties or relations. */
export const blueprintErrors = (plans: BlueprintPlan[]): string[] =>
	plans
		.filter((plan) => plan.removes.length > 0)
		.map(
			(plan) =>
				`Blueprint ${plan.identifier}: the file leaves out ${plan.removes.join(', ')}, which an update would delete ` +
				'with their data. Add them to the file, or delete them in Port first.',
		);

export const applyBlueprints = async (port: PortClient, plans: BlueprintPlan[]): Promise<void> => {
	for (const plan of plans) {
		if (plan.action === 'create') {
			await port.request('POST', '/v1/blueprints', { body: plan.body });
		} else {
			await port.request('PUT', `/v1/blueprints/${encodeURIComponent(plan.identifier)}`, { body: plan.body });
		}
		console.log(`  ${plan.action === 'create' ? 'created' : 'updated'} blueprint ${plan.identifier}`);
	}
};
