import type { ConfigService } from '@nestjs/config';

const TIMEOUT_MS = 15_000;
const TOKEN_MARGIN_MS = 5 * 60_000;

/** Why a connection is not up to date: the permission is gone, the Google project is not set up right, or no answer. */
export type GoogleProblem = 'access' | 'setup' | 'connection';

/**
 * `missing`: what was asked for is not there. `exists`: something with this ID is. `expired`: the access token ended
 * before its time; the next one may still work. `refused`: the account may not do this with this one thing.
 */
export class GoogleError extends Error {
  constructor(readonly kind: GoogleProblem | 'missing' | 'exists' | 'expired' | 'refused', readonly detail: string) {
    super(`Google: ${kind} (${detail})`);
  }
}

/** Signing in at Google and sending requests, for one OAuth client and one scope. */
export abstract class GoogleClient {
  protected authUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
  protected tokenUrl = 'https://oauth2.googleapis.com/token';
  protected revokeUrl = 'https://oauth2.googleapis.com/revoke';
  protected abstract apiUrl: string;

  private readonly tokens = new Map<string, { access: string; until: number }>();

  /** `id` and `secret` are the names of the settings that hold the OAuth client. */
  constructor(private readonly config: ConfigService, private readonly app: { id: string; secret: string; scope: string }) {}

  private get client() {
    return {
      client_id: this.config.get<string>(this.app.id)?.trim() ?? '',
      client_secret: this.config.get<string>(this.app.secret)?.trim() ?? '',
    };
  }

  get isConfigured(): boolean {
    return Boolean(this.client.client_id && this.client.client_secret);
  }

  /** The page on which the user allows the access. `prompt=consent` makes Google send a lasting token every time. */
  consentUrl(redirect_uri: string, state: string, more: string[] = []): string {
    const query = new URLSearchParams({
      client_id: this.client.client_id, redirect_uri, state, response_type: 'code', access_type: 'offline',
      prompt: 'consent select_account', scope: ['openid email', this.app.scope, ...more].join(' '),
    });
    return `${this.authUrl}?${query}`;
  }

  async exchange(code: string, redirect_uri: string): Promise<{ refreshToken?: string; email: string; isAllowed: boolean; scopes: string[] }> {
    const answer = await this.token({ grant_type: 'authorization_code', code, redirect_uri });
    // Google sent this itself over TLS, so the signature needs no check.
    const claims = JSON.parse(Buffer.from(String(answer.id_token ?? '').split('.')[1] ?? '', 'base64url').toString() || '{}');
    const scopes = String(answer.scope ?? '').split(' ');
    return {
      refreshToken: answer.refresh_token,
      email: String(claims.email ?? ''),
      // On Google's page, the user can untick single permissions.
      isAllowed: scopes.includes(this.app.scope),
      scopes,
    };
  }

  /** Google gives a token for an hour. It is used again until shortly before that. */
  async accessToken(refresh_token: string): Promise<string> {
    const known = this.tokens.get(refresh_token);
    if (known && known.until > Date.now()) return known.access;
    return this.freshToken(refresh_token);
  }

  /** Also tells whether the user still allows the access. */
  async freshToken(refresh_token: string): Promise<string> {
    this.tokens.delete(refresh_token);
    const { access_token, expires_in } = await this.token({ grant_type: 'refresh_token', refresh_token });
    this.tokens.set(refresh_token, { access: access_token, until: Date.now() + (Number(expires_in) || 0) * 1000 - TOKEN_MARGIN_MS });
    return access_token;
  }

  async revoke(token: string): Promise<void> {
    this.tokens.delete(token);
    await this.send(this.revokeUrl, { method: 'POST', body: new URLSearchParams({ token }) });
  }

  private async token(values: Record<string, string>): Promise<any> {
    const { ok, status, body } = await this.send(this.tokenUrl, {
      method: 'POST', body: new URLSearchParams({ ...this.client, ...values }),
    });
    if (ok) return body;
    const reason = typeof body?.error === 'string' ? body.error : '';
    if (reason === 'invalid_grant') throw new GoogleError('access', reason);
    const isSetup = ['invalid_client', 'unauthorized_client', 'redirect_uri_mismatch'].includes(reason);
    throw new GoogleError(isSetup ? 'setup' : 'connection', reason || String(status));
  }

  protected async call(access: string, method: string, path: string, content?: object): Promise<any> {
    const { ok, status, body } = await this.send(this.apiUrl + path, {
      method,
      headers: { authorization: `Bearer ${access}`, ...(content ? { 'content-type': 'application/json' } : {}) },
      body: content && JSON.stringify(content),
    });
    if (ok) return body;
    throw this.errorOf(status, body);
  }

  protected errorOf(status: number, body: any): GoogleError {
    const reason = String(body?.error?.errors?.[0]?.reason ?? '');
    const detail = `${status} ${reason}`.trim();
    if (status === 401) return new GoogleError('expired', detail);
    if (status === 404 || status === 410) return new GoogleError('missing', detail);
    if (status === 409) return new GoogleError('exists', detail);
    if (reason === 'accessNotConfigured') return new GoogleError('setup', detail);
    if (reason === 'insufficientPermissions') return new GoogleError('access', detail);
    return new GoogleError('connection', detail);
  }

  private async send(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; body: any }> {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      return { ok: response.ok, status: response.status, body: await this.bodyOf(response) };
    } catch (error) {
      throw new GoogleError('connection', error instanceof Error ? error.name : 'no answer');
    }
  }

  protected async bodyOf(response: Response): Promise<any> {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      // Not every error comes as JSON; its status is enough.
      return null;
    }
  }
}
