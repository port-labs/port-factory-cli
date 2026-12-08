import { pollUntil } from '../poll.ts';
import type { PortClient } from '../port/client.ts';

const RESYNC_AFTER_MS = 60_000;

/** Port relates each Claude stage to its `claude_agent` entity, so the line waits for the sync. */
export const waitForAgents = async (port: PortClient, installationId: string, agentIds: string[]) => {
	const pending = new Set(agentIds);
	let resynced = false;

	await pollUntil(`the integration to sync agents ${[...pending].join(', ')}`, async (elapsedMs) => {
		for (const id of [...pending]) {
			const { status } = await port.request('GET', `/v1/blueprints/claude_agent/entities/${encodeURIComponent(id)}`, {
				allow: [404],
			});
			if (status !== 404) {
				pending.delete(id);
			}
		}
		if (pending.size > 0 && !resynced && elapsedMs > RESYNC_AFTER_MS) {
			await port.request('POST', `/v1/integration/${encodeURIComponent(installationId)}/resync`, { body: {} });
			console.log(`  agents not synced after ${RESYNC_AFTER_MS / 1000}s, triggered a resync`);
			resynced = true;
		}
		return pending.size === 0;
	});
	console.log(`  ${agentIds.length} agent(s) are in Port`);
};
