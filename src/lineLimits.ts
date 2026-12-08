/**
 * Size limits that Port puts on a Software Factory line. Port checks them only when the line is saved, which
 * is after the agents and the workflows were already written, so a line that is too big would leave a half-applied
 * install. Checking them when the file is loaded fails the dry run, and a real install before it changes anything.
 *
 * Lengths count UTF-16 code units, matching the API validation.
 */
const MAX_TEXT = 20_000;
const MAX_TITLE = 200;
const MAX_STATUS_REASON = 500;
const MAX_STAGES = 30;
const MAX_CHECKPOINTS = 30;
const MIN_TRIES = 1;
const MAX_TRIES = 10;

type LineLike = Record<string, unknown> & { stages: Record<string, unknown>[] };

const textErrors = (where: string, value: unknown, max: number): string[] =>
	typeof value === 'string' && value.length > max
		? [`${where} has ${value.length} characters; Port allows at most ${max} (${value.length - max} too many)`]
		: [];

const countErrors = (where: string, value: unknown, max: number): string[] =>
	Array.isArray(value) && value.length > max
		? [`${where} has ${value.length} items; Port allows at most ${max}`]
		: [];

/** What in the line is over a Port limit; empty when it is within all of them. */
export const lineLimitErrors = (line: LineLike): string[] => {
	const errors = [
		...textErrors('line title', line.title, MAX_TITLE),
		...textErrors('line description', line.description, MAX_TEXT),
		...textErrors('line status_reason', line.status_reason, MAX_STATUS_REASON),
		...countErrors('line stages', line.stages, MAX_STAGES),
	];
	for (const stage of line.stages) {
		const where = `Stage "${String(stage.identifier)}"`;
		errors.push(
			...textErrors(`${where} title`, stage.title, MAX_TITLE),
			...textErrors(`${where} description`, stage.description, MAX_TEXT),
			...textErrors(`${where} instructions`, stage.instructions, MAX_TEXT),
			...countErrors(`${where} checkpoints`, stage.checkpoints, MAX_CHECKPOINTS),
		);
		if (typeof stage.max_tries === 'number' && (stage.max_tries < MIN_TRIES || stage.max_tries > MAX_TRIES)) {
			errors.push(`${where} max_tries is ${stage.max_tries}; it must be from ${MIN_TRIES} to ${MAX_TRIES}`);
		}
	}
	return errors;
};
