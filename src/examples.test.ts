import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadSpec } from './spec.ts';

test('every YAML file under examples/ passes loadSpec validation', async () => {
	const examplesDir = join(import.meta.dirname, '..', 'examples');
	const entries = (await readdir(examplesDir)).filter((name) => name.endsWith('.yaml') || name.endsWith('.yml')).sort();
	assert.ok(entries.length >= 3, 'expected example YAML files');

	for (const entry of entries) {
		const spec = await loadSpec(join(examplesDir, entry));
		assert.ok(spec, `${entry} should parse into a valid FactorySpec`);
	}
});
