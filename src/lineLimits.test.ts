import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { lineLimitErrors } from './lineLimits.ts';
import { loadSpec } from './spec.ts';

const stage = (extra: Record<string, unknown> = {}) => ({ identifier: 'code', executor: 'human', ...extra });
const line = (stages: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
	identifier: 'x',
	title: 'x',
	stages,
	...extra,
});

test('a line within every limit has no errors', () => {
	const errors = lineLimitErrors(
		line([stage({ instructions: 'a'.repeat(20_000), description: 'a'.repeat(20_000), max_tries: 10, checkpoints: [] })], {
			description: 'a'.repeat(20_000),
		}),
	);
	assert.deepEqual(errors, []);
});

test('instructions over 20000 characters name the stage and the excess', () => {
	const errors = lineLimitErrors(line([stage(), stage({ identifier: 'review', instructions: 'a'.repeat(20_001) })]));
	assert.equal(errors.length, 1);
	assert.match(errors[0] ?? '', /Stage "review" instructions has 20001 characters; Port allows at most 20000 \(1 too many\)/);
});

test('every other limit is checked', () => {
	const errors = lineLimitErrors(
		line(
			[
				stage({
					title: 'a'.repeat(201),
					description: 'a'.repeat(20_001),
					checkpoints: new Array(31).fill({}),
					max_tries: 11,
				}),
			],
			{ title: 'a'.repeat(201), description: 'a'.repeat(20_001), status_reason: 'a'.repeat(501) },
		),
	);
	assert.equal(errors.length, 7);
	assert.equal(lineLimitErrors(line([stage({ max_tries: 0 })])).length, 1);
	assert.equal(lineLimitErrors(line(new Array(31).fill(stage()))).length, 1);
});

test('loading a file with a stage that is too big fails before anything is installed', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'factory-cli-limits-'));
	try {
		const file = join(dir, 'line.yml');
		const yaml = (instructions: string) =>
			`line:\n  identifier: x\n  title: x\n  stages:\n    - identifier: code\n      executor: human\n      instructions: "${instructions}"\n`;
		await writeFile(file, yaml('a'.repeat(20_000)));
		await loadSpec(file);
		await writeFile(file, yaml('a'.repeat(20_001)));
		await assert.rejects(loadSpec(file), /Stage "code" instructions has 20001 characters/);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
