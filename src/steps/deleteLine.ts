import { z } from 'zod';

import type { PortClient } from '../port/client.ts';

const DeleteBodySchema = z.object({
	ok: z.literal(true).optional(),
	deletedWorkItems: z.number(),
	deleting: z.boolean(),
});

export type DeleteLineResult = {
	deletedWorkItems: number;
	calls: number;
};

/**
 * Deletes a factory line via DELETE /v1/factory/lines/:line.
 * A line with many work items is emptied in batches (HTTP 202 / deleting: true); call again until done.
 * Does not remove Anthropic agents, environments, vaults, or the Claude integration.
 */
export const deleteLine = async (
	port: PortClient,
	lineIdentifier: string,
	deleteWorkItems: boolean,
): Promise<DeleteLineResult> => {
	let deletedWorkItems = 0;
	let calls = 0;
	for (;;) {
		calls += 1;
		const query = deleteWorkItems ? '?delete_work_items=true' : '?delete_work_items=false';
		const { body } = await port.request(
			'DELETE',
			`/v1/factory/lines/${encodeURIComponent(lineIdentifier)}${query}`,
		);
		const parsed = DeleteBodySchema.safeParse(body);
		if (!parsed.success) {
			throw new Error(`Unexpected response from DELETE /v1/factory/lines/${lineIdentifier}`);
		}
		deletedWorkItems += parsed.data.deletedWorkItems;
		console.log(
			`  call ${calls}: deleted ${parsed.data.deletedWorkItems} work item(s) this batch` +
				(parsed.data.deleting ? ' (more remain)' : ''),
		);
		if (!parsed.data.deleting) {
			return { deletedWorkItems, calls };
		}
	}
};
