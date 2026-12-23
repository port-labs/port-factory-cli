import assert from 'node:assert/strict';
import test from 'node:test';

import { PermissionsSchema } from '../permissions.ts';
import type { PortClient } from '../port/client.ts';
import type { FactorySpec } from '../spec.ts';
import { applyPermissions, planPermissions, settlePermissions } from './permissions.ts';

type Call = { method: string; path: string };

/** A Port that answers GET /v1/blueprints/<id>/permissions from `live`, and 404 for a blueprint it doesn't have. */
const fakePort = (live: Record<string, Record<string, unknown>>) => {
	const calls: Call[] = [];
	const port = {
		request: async (method: string, path: string, options: { allow?: number[] } = {}) => {
			calls.push({ method, path });
			const id = decodeURIComponent(path.split('/')[3] ?? '');
			const entities = live[id];
			if (entities === undefined) {
				if (options.allow?.includes(404)) {
					return { status: 404, body: undefined };
				}
				throw new Error(`unexpected 404 for ${path}`);
			}
			return { status: 200, body: { entities } };
		},
	} as unknown as PortClient;
	return { port, calls };
};

const specWith = (permissions: unknown) => ({ permissions: PermissionsSchema.parse(permissions) }) as FactorySpec;

const LIVE_SUGGESTION = {
	register: { roles: ['Admin', 'factory_suggestion-moderator'], users: [], teams: [], ownedByTeam: false },
	update: { roles: ['Admin', 'factory_suggestion-moderator'], users: [], teams: [], ownedByTeam: false },
};

test('permissions accept any blueprint, and still refuse an unknown key', () => {
	assert.ok(PermissionsSchema.safeParse({ factory_suggestion: { update: { teams: ['t'] } } }).success);
	assert.ok(PermissionsSchema.safeParse({ _factory_work_item: { update: { teams: ['t'] } } }).success);
	assert.ok(!PermissionsSchema.safeParse({ factory_suggestion: { delete: { teams: ['t'] } } }).success);
	assert.ok(!PermissionsSchema.safeParse({ '': { update: { teams: ['t'] } } }).success);
});

test('a blueprint that is not a factory one is planned from what is on it', async () => {
	const { port } = fakePort({ factory_suggestion: LIVE_SUGGESTION });
	const spec = specWith({ factory_suggestion: { register: { teams: ['line-sa'] }, update: { teams: ['line-sa'] } } });
	const [plan] = await planPermissions(port, spec);
	assert.equal(plan?.action, 'update');
	assert.deepEqual(plan?.changed, ['register', 'update']);
	assert.deepEqual(plan?.body.entities.update, {
		roles: ['Admin', 'factory_suggestion-moderator'],
		users: [],
		teams: ['line-sa'],
		ownedByTeam: false,
	});
});

test('a run with nothing to change plans nothing', async () => {
	const { port } = fakePort({ factory_suggestion: LIVE_SUGGESTION });
	const spec = specWith({ factory_suggestion: { update: { roles: ['factory_suggestion-moderator', 'Admin'] } } });
	const [plan] = await planPermissions(port, spec);
	assert.equal(plan?.action, 'unchanged');
});

test('a blueprint the file creates is planned later, and read once it exists', async () => {
	const live: Record<string, Record<string, unknown>> = {};
	const { port, calls } = fakePort(live);
	const spec = specWith({ factory_part_rollup: { update: { teams: ['line-sa'] } } });

	const plans = await planPermissions(port, spec, new Set(['factory_part_rollup']));
	assert.equal(plans[0]?.pending, true);
	assert.equal(plans[0]?.action, 'update');
	assert.deepEqual(calls, [], 'nothing is read before the blueprint exists');

	live.factory_part_rollup = { update: { roles: ['Admin'], users: [], teams: [], ownedByTeam: false } };
	const settled = await settlePermissions(port, spec, plans);
	assert.equal(settled[0]?.pending, undefined);
	assert.deepEqual(settled[0]?.changed, ['update']);
	assert.deepEqual((settled[0]?.body.entities.update as { teams: string[] }).teams, ['line-sa']);
});

test('plans that are not pending are applied as planned, without reading again', async () => {
	const { port, calls } = fakePort({ factory_suggestion: LIVE_SUGGESTION });
	const spec = specWith({ factory_suggestion: { update: { teams: ['line-sa'] } } });
	const plans = await planPermissions(port, spec);
	const readsBefore = calls.length;
	assert.equal(await settlePermissions(port, spec, plans), plans);
	assert.equal(calls.length, readsBefore);
});

test('a blueprint that is neither in the org nor created by the file stops the install with a clear message', async () => {
	const { port } = fakePort({});
	const spec = specWith({ nope: { update: { teams: ['line-sa'] } } });
	await assert.rejects(planPermissions(port, spec), /blueprint "nope" is not in the org, and this file doesn't create it/);
});

const WORK_ITEM_UPDATE_POLICY = {
	combinator: 'or',
	rules: [{ property: { path: ['assignee'] }, operator: 'matchAny', value: { context: 'user', property: '$identifier' } }],
};

const LIVE_WORK_ITEM = {
	read: { roles: ['Admin', 'Member'], users: [], teams: ['line-sa'], ownedByTeam: true },
	register: {
		roles: ['Admin'],
		users: [],
		teams: ['line-sa'],
		ownedByTeam: true,
		policy: { combinator: 'and', rules: [{ property: 'line_identifier', operator: 'notIn', value: ['a'] }] },
	},
	update: { roles: ['Admin'], users: [], teams: ['line-sa'], ownedByTeam: false, policy: WORK_ITEM_UPDATE_POLICY },
};

/**
 * A Port that keeps its permissions in `live`, like Port does: a PATCH sets the actions it names and drops the policy of
 * the entity actions it does not name. With `forgetful`, it also drops the policy of the actions it does name.
 */
const statefulPort = (live: Record<string, Record<string, Record<string, unknown>>>, forgetful = false) => {
	const patches: Record<string, unknown>[] = [];
	const port = {
		request: async (method: string, path: string, options: { body?: { entities: Record<string, unknown> } } = {}) => {
			const id = decodeURIComponent(path.split('/')[3] ?? '');
			const entities = live[id] as Record<string, Record<string, unknown>>;
			if (method === 'PATCH') {
				const sent = options.body?.entities ?? {};
				patches.push(sent);
				for (const action of Object.keys(entities)) {
					const { policy: _dropped, ...withoutPolicy } = entities[action] ?? {};
					entities[action] = withoutPolicy;
				}
				for (const [action, fields] of Object.entries(sent)) {
					const { policy, ...rest } = fields as Record<string, unknown>;
					entities[action] = forgetful || policy === undefined ? rest : { ...rest, policy };
				}
			}
			return { status: 200, body: { entities } };
		},
	} as unknown as PortClient;
	return { port, patches };
};

test('a change to one action is sent with every action of the blueprint, so Port keeps the policy of the others', async () => {
	const live = { _factory_work_item: structuredClone(LIVE_WORK_ITEM) };
	const { port, patches } = statefulPort(live);
	const newPolicy = { combinator: 'and', rules: [{ property: 'line_identifier', operator: 'notIn', value: ['a', 'b'] }] };
	const spec = specWith({ _factory_work_item: { register: { policy: newPolicy } } });

	const plans = await planPermissions(port, spec);
	assert.deepEqual(plans[0]?.changed, ['register']);
	assert.deepEqual(Object.keys(plans[0]?.body.entities ?? {}).sort(), ['read', 'register', 'update']);

	assert.equal(await applyPermissions(port, plans), 1);
	assert.equal(patches.length, 1);
	assert.deepEqual(live._factory_work_item.register?.policy, newPolicy);
	assert.deepEqual(live._factory_work_item.update?.policy, WORK_ITEM_UPDATE_POLICY, 'the update policy is still there');
	assert.equal(live._factory_work_item.read?.ownedByTeam, true);
});

test('a blueprint with nothing to change is not sent', async () => {
	const live = { _factory_work_item: structuredClone(LIVE_WORK_ITEM) };
	const { port, patches } = statefulPort(live);
	const spec = specWith({ _factory_work_item: { update: { policy: WORK_ITEM_UPDATE_POLICY } } });
	const plans = await planPermissions(port, spec);
	assert.equal(plans[0]?.action, 'unchanged');
	assert.equal(await applyPermissions(port, plans), 0);
	assert.deepEqual(patches, []);
});

test('the install fails when Port does not hold what was sent', async () => {
	const live = { _factory_work_item: structuredClone(LIVE_WORK_ITEM) };
	const { port } = statefulPort(live, true);
	const spec = specWith({ _factory_work_item: { register: { teams: ['other-sa'] } } });
	const plans = await planPermissions(port, spec);
	await assert.rejects(applyPermissions(port, plans), /Port does not hold what was sent for register, update/);
});
