import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { startSession } from './auth.ts';
import { AppError } from './errors.ts';
import type { Store } from './store.ts';
import type { GoogleResult, GoogleStart } from './types.ts';

// OAuth 2.0 device flow (RFC 8628). The usual redirect cannot work here: Google does not redirect to a home network
// address, and Expo Go cannot register the app's own link.
const Started = z.object({ device_code: z.string(), user_code: z.string(), verification_url: z.url(), expires_in: z.number(), interval: z.number().default(5) });
const Person = z.object({ sub: z.string().min(1), email: z.email(), email_verified: z.union([z.boolean(), z.string()]).transform(v => v === true || v === 'true') });
const MAX_FLOWS = 5;
/** How long a finished sign-in can be asked for again, in case the phone missed the reply. */
const REPEAT_MS = 2 * 60_000;

type Person = z.infer<typeof Person>;
/** What was learned so far is kept, so a lost reply can be asked for again. */
type Flow = {
  deviceCode: string; ip: string; linkTo: string | null; interval: number; next: number; expires: number;
  accessToken?: string; person?: Person; result?: GoogleResult;
};

export class GoogleSignIn {
  private store: Store;
  private client: { id: string; secret: string };
  private fetch: typeof fetch;
  private flows = new Map<string, Flow>();

  constructor(store: Store, client: { id: string; secret: string }, fetcher: typeof fetch = fetch) {
    this.store = store;
    this.client = client;
    this.fetch = fetcher;
  }

  private async send(url: string, init: RequestInit): Promise<{ ok: boolean; body: unknown }> {
    let res: Response, body: unknown;
    try {
      res = await this.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
      body = await res.json();
    } catch {
      throw new AppError('google_offline', 'The PC could not reach Google. Check its internet connection, then try again.', 503, true);
    }
    // Google also reports its rate limit as a 403 with an error_code.
    if (res.status === 429 || res.status >= 500 || (body as { error_code?: string } | null)?.error_code === 'rate_limit_exceeded') {
      throw new AppError('google_offline', 'Google is busy. Wait a minute, then try again.', 503, true);
    }
    return { ok: res.ok, body };
  }

  /** `linkTo` is the signed-in user who wants to connect Google, or null to sign in. */
  async start(ip: string, linkTo: string | null): Promise<GoogleStart> {
    const { ok, body } = await this.send('https://oauth2.googleapis.com/device/code', { method: 'POST', body: new URLSearchParams({ client_id: this.client.id, scope: 'openid email' }) });
    const r = Started.safeParse(body);
    if (!ok || !r.success) throw new AppError('google_setup', 'Google did not accept this app. Check the Google settings in server/.env.', 502);
    const now = Date.now();
    for (const [id, f] of this.flows) if (f.expires <= now) this.flows.delete(id);
    const mine = [...this.flows].filter(([, f]) => f.ip === ip);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - MAX_FLOWS + 1))) this.flows.delete(id);
    const flowId = randomBytes(32).toString('base64url');
    const { interval } = r.data;
    this.flows.set(flowId, { deviceCode: r.data.device_code, ip, linkTo, interval, next: now + interval * 1000, expires: now + r.data.expires_in * 1000 });
    return { flowId, userCode: r.data.user_code, url: r.data.verification_url, interval };
  }

  /** The phone calls this until the person has answered on Google's page. `create` agrees to a new account. */
  async finish(flowId: string, signedInAs: string | null, create = false): Promise<GoogleResult> {
    const flow = this.flows.get(flowId);
    if (!flow || flow.expires <= Date.now()) {
      this.flows.delete(flowId);
      throw new AppError('google_expired', 'This Google sign-in has expired. Start again.', 410);
    }
    if (flow.linkTo && flow.linkTo !== signedInAs) throw new AppError('signed_out', 'You are signed out. Sign in, then connect Google again.', 401);
    if (flow.result) return flow.result;
    if (!flow.person) {
      if (Date.now() < flow.next) return { pending: true };
      flow.next = Infinity; // One request to Google at a time.
      try {
        flow.accessToken ??= await this.token(flow);
        if (!flow.accessToken) return { pending: true };
        flow.person = await this.person(flow.accessToken);
        flow.accessToken = undefined;
      } catch (e) {
        if (!(e instanceof AppError && e.retryable)) this.flows.delete(flowId);
        throw e;
      } finally {
        flow.next = Date.now() + flow.interval * 1000;
      }
    }
    const result = this.enter(flow.person, flow.linkTo, create);
    if ('session' in result) {
      flow.result = result;
      flow.expires = Math.min(flow.expires, Date.now() + REPEAT_MS);
    }
    return result;
  }

  /** Returns undefined while the person has not answered yet. */
  private async token(flow: Flow): Promise<string | undefined> {
    const { ok, body } = await this.send('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
      client_id: this.client.id, client_secret: this.client.secret, device_code: flow.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }) });
    const token = z.object({ access_token: z.string().min(1) }).safeParse(body).data?.access_token;
    if (ok && token) return token;
    const error = z.object({ error: z.string() }).safeParse(body).data?.error;
    if (error === 'slow_down') flow.interval += 5;
    if (error === 'slow_down' || error === 'authorization_pending') return undefined;
    if (error === 'access_denied') throw new AppError('google_denied', 'Google sign-in was cancelled.', 403);
    if (error === 'invalid_client') throw new AppError('google_setup', 'Google did not accept this app. Check the Google settings in server/.env.', 502);
    throw new AppError('google_failed', 'Google sign-in did not work. Start again.', 502);
  }

  /** Asks Google who approved. */
  private async person(token: string): Promise<Person> {
    const { ok, body } = await this.send('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` } });
    const r = Person.safeParse(body);
    if (!ok || !r.success) throw new AppError('google_failed', 'Google sign-in did not work. Start again.', 502);
    return r.data;
  }

  private enter({ sub, email, email_verified }: Person, linkTo: string | null, create: boolean): GoogleResult {
    const owner = this.store.userByGoogle(sub);
    if (linkTo) {
      if (owner?.id !== linkTo && !this.store.linkGoogle(sub, linkTo)) throw new AppError('google_taken', 'That Google account, or this one, is already connected to another. To disconnect one, run reset-password.cmd on the PC for that account.', 409);
      return { pending: false, session: null };
    }
    if (owner) return { pending: false, session: startSession(this.store, owner) };
    if (!email_verified) throw new AppError('google_email', 'Verify your email address with Google first.', 403);
    // Never joined by email alone: password sign-up does not prove who owns the address.
    if (this.store.userByEmail(email.toLowerCase())) throw new AppError('email_taken', 'That email already has an account. Sign in with its password, then tap Connect Google on the home screen.', 409);
    // Asked first, because someone with an account under another email may not want a second, empty one.
    if (!create) return { pending: false, newEmail: email.toLowerCase() };
    const user = this.store.addUser(email.toLowerCase(), '')!;
    this.store.linkGoogle(sub, user.id);
    return { pending: false, session: startSession(this.store, user) };
  }
}
