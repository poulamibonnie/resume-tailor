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

type Flow = { deviceCode: string; ip: string; linkTo: string | null; interval: number; next: number; expires: number };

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
    try {
      const res = await this.fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
      return { ok: res.ok, body: await res.json() };
    } catch {
      throw new AppError('google_offline', 'The PC could not reach Google. Check its internet connection, then try again.', 503, true);
    }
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

  /** The phone calls this until the person has answered on Google's page. */
  async finish(flowId: string, signedInAs: string | null): Promise<GoogleResult> {
    const flow = this.flows.get(flowId);
    if (!flow || flow.expires <= Date.now()) {
      this.flows.delete(flowId);
      throw new AppError('google_expired', 'This Google sign-in has expired. Start again.', 410);
    }
    if (flow.linkTo && flow.linkTo !== signedInAs) throw new AppError('signed_out', 'You are signed out. Sign in, then connect Google again.', 401);
    if (Date.now() < flow.next) return { pending: true };
    flow.next = Infinity; // One request to Google at a time.
    try {
      const { ok, body } = await this.send('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
        client_id: this.client.id, client_secret: this.client.secret, device_code: flow.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }) });
      if (!ok) {
        const error = z.object({ error: z.string() }).safeParse(body).data?.error;
        if (error === 'slow_down') flow.interval += 5;
        if (error === 'slow_down' || error === 'authorization_pending') return { pending: true };
        this.flows.delete(flowId);
        if (error === 'access_denied') throw new AppError('google_denied', 'Google sign-in was cancelled.', 403);
        if (error === 'invalid_client') throw new AppError('google_setup', 'Google did not accept this app. Check the Google settings in server/.env.', 502);
        throw new AppError('google_failed', 'Google sign-in did not work. Start again.', 502);
      }
      this.flows.delete(flowId); // Google accepts each code once.
      return this.enter(await this.person(body), flow.linkTo);
    } finally {
      flow.next = Date.now() + flow.interval * 1000;
    }
  }

  /** Asks Google who approved. The token is used once and never saved. */
  private async person(tokens: unknown) {
    const token = z.object({ access_token: z.string() }).safeParse(tokens).data?.access_token;
    const { ok, body } = token ? await this.send('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` } }) : { ok: false, body: null };
    const r = Person.safeParse(body);
    if (!ok || !r.success) throw new AppError('google_failed', 'Google sign-in did not work. Start again.', 502);
    return r.data;
  }

  private enter({ sub, email, email_verified }: z.infer<typeof Person>, linkTo: string | null): GoogleResult {
    const owner = this.store.userByGoogle(sub);
    if (linkTo) {
      if (owner?.id !== linkTo && !this.store.linkGoogle(sub, linkTo)) throw new AppError('google_taken', 'That Google account, or this one, is already connected to another.', 409);
      return { pending: false, session: null };
    }
    if (owner) return { pending: false, session: startSession(this.store, owner) };
    if (!email_verified) throw new AppError('google_email', 'Verify your email address with Google first.', 403);
    // Never joined by email alone: password sign-up does not prove who owns the address.
    const user = this.store.addUser(email.toLowerCase(), '');
    if (!user) throw new AppError('email_taken', 'That email already has an account. Sign in with its password, then tap Connect Google on the home screen.', 409);
    this.store.linkGoogle(sub, user.id);
    return { pending: false, session: startSession(this.store, user) };
  }
}
