import { z } from 'zod';

const ErrorBodySchema = z.looseObject({ error: z.string().optional(), message: z.string().optional() });

const HINTS: Record<string, string> = {
	feature_not_enabled: 'The org needs the SOFTWARE_FACTORY feature flag. Contact Port support to enable it.',
	missing_permissions:
		'The Port credentials need admin rights in the org (changing blueprint permissions needs an org admin).',
	line_has_work_items: 'Pass --delete-work-items to delete the line together with its work items.',
};

export class PortApiError extends Error {
	constructor(
		readonly method: string,
		readonly path: string,
		readonly status: number,
		readonly code: string | undefined,
		message: string,
	) {
		super(message);
	}
}

export type PortResponse = { status: number; body: unknown };

export class PortClient {
	/** The token request is kept (not the token), so requests that start together share one token. */
	private token: Promise<string> | undefined;

	constructor(
		private readonly baseUrl: string,
		private readonly clientId: string,
		private readonly clientSecret: string,
	) {}

	private accessToken(): Promise<string> {
		this.token ??= this.fetchAccessToken().catch((error: unknown) => {
			this.token = undefined;
			throw error;
		});
		return this.token;
	}

	private async fetchAccessToken(): Promise<string> {
		const { body } = await this.send('POST', '/v1/auth/access_token', {
			body: { clientId: this.clientId, clientSecret: this.clientSecret },
		});
		const parsed = z.object({ accessToken: z.string() }).safeParse(body);
		if (!parsed.success) {
			throw new Error('Port did not return an access token');
		}
		return parsed.data.accessToken;
	}

	/** Gets a new token after Port rejected `rejected`. Requests that got the same 401 share the new token. */
	private async refreshAccessToken(rejected: string): Promise<string> {
		if ((await this.token) === rejected) {
			this.token = undefined;
		}
		return this.accessToken();
	}

	/**
	 * Throws PortApiError on any status outside 2xx, unless it's listed in `allow`. Redirects aren't followed.
	 * Port sometimes answers 401 for a token it issued: the request is then sent once more with a new token.
	 * A 401 means Port did not run the request, so the retry can't repeat a change.
	 */
	async request(
		method: string,
		path: string,
		options: { body?: unknown; allow?: number[] } = {},
	): Promise<PortResponse> {
		const token = await this.accessToken();
		try {
			return await this.send(method, path, { ...options, token });
		} catch (error) {
			if (!(error instanceof PortApiError) || error.status !== 401) {
				throw error;
			}
			console.warn(`  Port answered 401 for ${method} ${path}; getting a new access token and trying once more`);
			return this.send(method, path, { ...options, token: await this.refreshAccessToken(token) });
		}
	}

	private async send(
		method: string,
		path: string,
		{ body, allow = [], token }: { body?: unknown; allow?: number[]; token?: string },
	): Promise<PortResponse> {
		const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' };
		if (token) {
			headers.authorization = `Bearer ${token}`;
		}
		const response = await fetch(`${this.baseUrl}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
			redirect: 'manual',
		});
		const text = await response.text();
		const parsed: unknown = text ? safeJson(text) : undefined;
		if (response.ok || allow.includes(response.status)) {
			return { status: response.status, body: parsed };
		}
		const error = ErrorBodySchema.safeParse(parsed);
		const code = error.success ? error.data.error : undefined;
		const detail = (error.success ? error.data.message : undefined) ?? text.slice(0, 500);
		const hint = code ? HINTS[code] : undefined;
		throw new PortApiError(
			method,
			path,
			response.status,
			code,
			`${method} ${path} failed with ${response.status}${code ? ` ${code}` : ''}: ${detail}${hint ? `\n${hint}` : ''}`,
		);
	}
}

const safeJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
};
