import { isDeepStrictEqual } from 'node:util';

import { z } from 'zod';

import { type BlueprintPermissions, ENTITY_ACTIONS, PER_NAME_ACTIONS } from '../permissions.ts';
import type { PortClient } from '../port/client.ts';
import type { FactorySpec } from '../spec.ts';

type Fields = Record<string, unknown>;

export type PermissionsPlan = {
	blueprint: string;
	action: 'unchanged' | 'update';
	/** What differs: an action (`update`) or a property/relation of one (`updateProperties.state`). */
	changed: string[];
	/** The PATCH body: only the changed actions, merged with what is on the blueprint. */
	body: { entities: Fields };
	/** The blueprint is created by the same file, so its permissions are read and planned again once it exists. */
	pending?: boolean;
};

const FieldsSchema = z.record(z.string(), z.unknown());
const EntitiesSchema = z.record(z.string(), z.unknown());

/** GET answers with the entities at the top or under `permissions`. */
const CurrentSchema = z.union([
	z.object({ entities: EntitiesSchema }),
	z.object({ permissions: z.object({ entities: EntitiesSchema }) }),
]);

const PRINCIPAL_LISTS = ['roles', 'users', 'teams'];

/** Same principals in another order are the same permission. */
const normalize = (fields: Fields): Fields =>
	Object.fromEntries(
		Object.entries(fields).map(([key, value]) => [
			key,
			PRINCIPAL_LISTS.includes(key) && Array.isArray(value) ? [...value].sort() : value,
		]),
	);

const asFields = (value: unknown): Fields => {
	const parsed = FieldsSchema.safeParse(value);
	return parsed.success ? parsed.data : {};
};

const readCurrent = async (port: PortClient, blueprint: string): Promise<Fields> => {
	const { status, body } = await port.request('GET', `/v1/blueprints/${encodeURIComponent(blueprint)}/permissions`, {
		allow: [404],
	});
	if (status === 404) {
		throw new Error(
			`permissions: the blueprint "${blueprint}" is not in the org, and this file doesn't create it. ` +
				'Install the file that defines it first, or put its permissions in that file.',
		);
	}
	const parsed = CurrentSchema.safeParse(body);
	if (!parsed.success) {
		throw new Error(`Unexpected response from GET /v1/blueprints/${blueprint}/permissions`);
	}
	return 'entities' in parsed.data ? parsed.data.entities : parsed.data.permissions.entities;
};

/** The action as it should be: what is on the blueprint, with the fields of the file on top. */
const mergeAction = (current: unknown, declared: Fields): Fields => ({ ...asFields(current), ...declared });

const planBlueprint = (blueprint: string, declared: BlueprintPermissions, current: Fields): PermissionsPlan => {
	const changed: string[] = [];
	const entities: Fields = {};

	for (const action of ENTITY_ACTIONS) {
		const wanted = declared[action];
		if (!wanted) {
			continue;
		}
		const merged = mergeAction(current[action], wanted);
		if (!isDeepStrictEqual(normalize(merged), normalize(asFields(current[action])))) {
			changed.push(action);
			entities[action] = merged;
		}
	}

	for (const action of PER_NAME_ACTIONS) {
		const wanted = declared[action];
		if (!wanted) {
			continue;
		}
		const currentByName = asFields(current[action]);
		const mergedByName: Fields = {};
		for (const [name, fields] of Object.entries(wanted)) {
			const merged = mergeAction(currentByName[name], fields);
			if (!isDeepStrictEqual(normalize(merged), normalize(asFields(currentByName[name])))) {
				changed.push(`${action}.${name}`);
				mergedByName[name] = merged;
			}
		}
		if (Object.keys(mergedByName).length > 0) {
			entities[action] = mergedByName;
		}
	}

	if (changed.length > 0) {
		// Port drops the policy of an entity action that the PATCH does not name, so send every action the blueprint
		// has, even the ones that did not change and the ones the file does not declare.
		for (const action of ENTITY_ACTIONS) {
			if (!(action in entities) && current[action] !== undefined) {
				entities[action] = asFields(current[action]);
			}
		}
	}

	return { blueprint, action: changed.length > 0 ? 'update' : 'unchanged', changed, body: { entities } };
};

const sameFields = (a: unknown, b: unknown): boolean => isDeepStrictEqual(normalize(asFields(a)), normalize(asFields(b)));

/** What Port holds after the PATCH, against what the PATCH asked for: the names of the actions that differ. */
const findMismatches = (plan: PermissionsPlan, live: Fields): string[] => {
	const mismatches: string[] = [];
	for (const [action, wanted] of Object.entries(plan.body.entities)) {
		if (!(PER_NAME_ACTIONS as readonly string[]).includes(action)) {
			if (!sameFields(wanted, live[action])) {
				mismatches.push(action);
			}
			continue;
		}
		const liveByName = asFields(live[action]);
		for (const [name, fields] of Object.entries(asFields(wanted))) {
			if (!sameFields(fields, liveByName[name])) {
				mismatches.push(`${action}.${name}`);
			}
		}
	}
	return mismatches;
};

/**
 * Reads only: which of the declared permissions differ from what is on each blueprint. A blueprint that the same file
 * creates (`creating`) has nothing to read yet: it is planned as an update, and `settlePermissions` reads it after the
 * blueprints are written.
 */
export const planPermissions = async (
	port: PortClient,
	spec: FactorySpec,
	creating: ReadonlySet<string> = new Set(),
): Promise<PermissionsPlan[]> => {
	const plans: PermissionsPlan[] = [];
	for (const [blueprint, declared] of Object.entries(spec.permissions)) {
		if (creating.has(blueprint)) {
			plans.push({
				blueprint,
				action: 'update',
				changed: ['after the blueprint is created'],
				body: { entities: {} },
				pending: true,
			});
			continue;
		}
		plans.push(planBlueprint(blueprint, declared, await readCurrent(port, blueprint)));
	}
	return plans;
};

/** The plans to apply once the blueprints of the file are written: pending ones are read and planned again. */
export const settlePermissions = async (
	port: PortClient,
	spec: FactorySpec,
	plans: PermissionsPlan[],
): Promise<PermissionsPlan[]> => (plans.some((plan) => plan.pending) ? planPermissions(port, spec) : plans);

/**
 * Sends the changed blueprints only, so a run that changes nothing writes nothing. A changed blueprint is sent with all
 * its entity actions (see `planBlueprint`), then read back: the install fails when Port holds something other than what
 * was sent. Returns how many blueprints changed.
 */
export const applyPermissions = async (port: PortClient, plans: PermissionsPlan[]): Promise<number> => {
	let updated = 0;
	for (const plan of plans) {
		if (plan.action === 'unchanged') {
			continue;
		}
		await port.request('PATCH', `/v1/blueprints/${encodeURIComponent(plan.blueprint)}/permissions`, {
			body: plan.body,
		});
		const mismatches = findMismatches(plan, await readCurrent(port, plan.blueprint));
		if (mismatches.length > 0) {
			throw new Error(
				`permissions of ${plan.blueprint}: Port does not hold what was sent for ${mismatches.join(', ')}. ` +
					'Read the permissions of the blueprint and fix them by hand.',
			);
		}
		updated += 1;
		console.log(`  updated permissions of ${plan.blueprint}: ${plan.changed.join(', ')}`);
	}
	return updated;
};
