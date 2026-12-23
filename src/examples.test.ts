import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadSpec } from './spec.ts';

test('every YAML file under examples/ and templates/ passes loadSpec validation', async () => {
	for (const folder of ['examples', 'templates']) {
		const dir = join(import.meta.dirname, '..', folder);
		const entries = (await readdir(dir)).filter((name) => name.endsWith('.yaml') || name.endsWith('.yml')).sort();
		assert.ok(entries.length >= 3, `expected YAML files under ${folder}/`);

		for (const entry of entries) {
			const spec = await loadSpec(join(dir, entry));
			assert.ok(spec, `${folder}/${entry} should parse into a valid FactorySpec`);
		}
	}
});
