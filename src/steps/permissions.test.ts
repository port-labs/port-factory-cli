import assert from 'node:assert/strict';
import test from 'node:test';

import { PermissionsSchema } from '../permissions.ts';
import type { PortClient } from '../port/client.ts';
import type { FactorySpec } from '../spec.ts';
import { planPermissions, settlePermissions } from './permissions.ts';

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
