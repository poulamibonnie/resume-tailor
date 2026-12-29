import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { resetPassword } from '../src/auth.ts';
import { DemoAi } from '../src/demo.ts';
import { GoogleSignIn } from '../src/google.ts';
import { buildServer } from '../src/server.ts';
import { Store } from '../src/store.ts';

// A stand-in for Google. No request leaves this PC.
type Reply = { status?: number; body: unknown };
function setup(t: TestContext, configured = true) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const store = new Store(':memory:');
  const sent: { url: string; body: string; auth: string | null }[] = [];
  let token: Reply = { status: 428, body: { error: 'authorization_pending' } };
  let down: Record<string, number> = {}; // Path ending -> HTTP status of an outage.
  let person: Record<string, unknown> = { sub: 'g1', email: 'Ann@example.com', email_verified: true };
  const fake = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: String(init.body ?? ''), auth: new Headers(init.headers).get('authorization') });
    const broken = Object.keys(down).find(path => url.endsWith(path));
    if (broken) return new Response('{"error":"internal_failure"}', { status: down[broken]! });
    const r: Reply = url.endsWith('/device/code') ? { body: { device_code: 'secret-device', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 5 } }
      : url.endsWith('/token') ? token : { body: person };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  const google = configured ? new GoogleSignIn(store, { id: 'client', secret: 'hidden' }, fake) : null;
  const server = buildServer({ store, ai: () => new DemoAi(0), accessCode: 'CODE', demo: true, limitUsd: 20, google });
  const call = async (method: 'GET' | 'POST', url: string, payload?: object, session = '') => {
    const r = await server.inject({ method, url: `/v1${url}`, payload, headers: { 'x-access-code': 'CODE', authorization: `Bearer ${session}` } });
    return { status: r.statusCode, body: r.json() };
  };
  const wait = (ms = 5000) => t.mock.timers.tick(ms);
  const approve = (as: Partial<typeof person> = {}) => { person = { ...person, ...as }; token = { body: { access_token: 'at', refresh_token: 'rt' } }; };
  const fail = (status: number, error: string) => { token = { status, body: { error } }; };
  /** Starts, waits and finishes in one go. */
  const enter = async (path = '/auth/google', session = '') => {
    const { flowId } = (await call('POST', path, path.endsWith('link') ? { password: 'long enough 1' } : undefined, session)).body;
    wait();
    return call('POST', '/auth/google/finish', { flowId, create: true }, session);
  };
  const password = async (email: string) => (await call('POST', '/auth/signup', { email, password: 'long enough 1' })).body.token as string;
  const outage = (paths: Record<string, number>) => { down = paths; };
  return { store, outage, sent, call, wait, approve, fail, enter, password };
}

test('Google sign-in creates an account, then signs in to the same one', async t => {
  const { store, call, wait, approve, enter, sent } = setup(t);
  assert.equal((await call('GET', '/status')).body.google, true);
  const start = await call('POST', '/auth/google');
  assert.equal(start.body.userCode, 'ABCD-EFGH');
  assert.ok(!/secret-device|hidden/.test(JSON.stringify(start.body)), 'the phone never gets the device code or secret');
  const { flowId } = start.body;
  const finish = (create = false) => call('POST', '/auth/google/finish', { flowId, create });
  assert.deepEqual((await finish()).body, { pending: true });
  assert.equal(sent.length, 1, 'Google is not asked before the interval is over');
  wait();
  assert.deepEqual((await finish()).body, { pending: true });
  approve();
  wait();
  assert.deepEqual((await finish()).body, { pending: false, newEmail: 'ann@example.com' });
  assert.equal(store.userByEmail('ann@example.com'), null, 'no account before the person agrees');
  const { session } = (await finish(true)).body;
  assert.equal(session.email, 'ann@example.com');
  assert.equal(sent.at(-1)!.auth, 'Bearer at');
  assert.deepEqual((await call('GET', '/account', undefined, session.token)).body, { email: 'ann@example.com', google: true });
  assert.deepEqual((await finish()).body.session, session, 'a lost reply can be asked for again');
  wait(120_000);
  assert.equal((await finish()).body.code, 'google_expired', 'but only for two minutes');
  // The same person, even after changing their Google email.
  approve({ email: 'new@example.com' });
  assert.equal((await enter()).body.session.email, 'ann@example.com');
});

test('a Google account has no password to guess', async t => {
  const { call, approve, enter } = setup(t);
  approve();
  await enter();
  for (const password of ['', 'long enough 1']) assert.equal((await call('POST', '/auth/login', { email: 'ann@example.com', password })).status, 401);
});

test('Google never takes over a password account until its owner connects it', async t => {
  const { call, approve, enter, password } = setup(t);
  const ann = await password('ann@example.com');
  approve();
  assert.equal((await enter()).body.code, 'email_taken');
  assert.deepEqual((await enter('/auth/google/link', ann)).body, { pending: false, session: null });
  assert.equal((await call('GET', '/account', undefined, ann)).body.google, true);
  assert.equal((await enter()).body.session.email, 'ann@example.com');
  const bob = await password('bob@example.com');
  assert.equal((await enter('/auth/google/link', bob)).body.code, 'google_taken');
  approve({ sub: 'g2' });
  assert.equal((await enter('/auth/google/link', ann)).body.code, 'google_taken', 'one Google account each');
});

test('only the person who started connecting can finish it', async t => {
  const { call, wait, approve, password } = setup(t);
  const ann = await password('ann@example.com'), bob = await password('bob@example.com');
  const { flowId } = (await call('POST', '/auth/google/link', { password: 'long enough 1' }, ann)).body;
  approve();
  wait();
  for (const session of ['', bob]) assert.equal((await call('POST', '/auth/google/finish', { flowId }, session)).status, 401);
  assert.equal((await call('POST', '/auth/google/finish', { flowId }, ann)).status, 200);
});

test('connecting Google needs the password, and a password reset disconnects it', async t => {
  const { store, call, approve, enter, password } = setup(t);
  const ann = await password('ann@example.com');
  assert.equal((await call('POST', '/auth/google/link', { password: 'a wrong guess' }, ann)).status, 403);
  approve();
  assert.equal((await enter('/auth/google/link', ann)).status, 200);
  await resetPassword(store, 'ann@example.com', 'a brand new one');
  assert.equal(store.userByGoogle('g1'), null);
  assert.equal((await enter()).body.code, 'email_taken');
});

test('an outage at Google keeps the sign-in alive', async t => {
  const { call, wait, approve, outage } = setup(t);
  outage({ '/device/code': 503 });
  assert.equal((await call('POST', '/auth/google')).body.code, 'google_offline');
  outage({});
  const { flowId } = (await call('POST', '/auth/google')).body;
  const finish = () => { wait(); return call('POST', '/auth/google/finish', { flowId, create: true }); };
  approve();
  for (const paths of [{ '/token': 503 }, { '/token': 429 }, { '/userinfo': 500 }] as Record<string, number>[]) {
    outage(paths);
    assert.equal((await finish()).body.code, 'google_offline');
  }
  outage({ '/token': 400 }); // Google takes each code once, so the token must not be asked for again.
  assert.equal((await finish()).body.session.email, 'ann@example.com');
});

test('refused, expired, slowed and unverified sign-ins', async t => {
  const { call, wait, approve, fail, enter, sent } = setup(t);
  fail(403, 'access_denied');
  assert.equal((await enter()).body.code, 'google_denied');
  fail(403, 'slow_down');
  const { flowId } = (await call('POST', '/auth/google')).body;
  const finish = () => call('POST', '/auth/google/finish', { flowId });
  wait();
  assert.deepEqual((await finish()).body, { pending: true });
  const asked = sent.length;
  wait();
  await finish();
  assert.equal(sent.length, asked, 'waits longer after Google says to slow down');
  wait(1_800_000);
  assert.equal((await finish()).body.code, 'google_expired');
  approve({ email_verified: 'false' });
  assert.equal((await enter()).body.code, 'google_email');
});

test('Google sign-in is off until it is set up', async t => {
  const { call } = setup(t, false);
  assert.equal((await call('GET', '/status')).body.google, false);
  assert.equal((await call('POST', '/auth/google')).body.code, 'google_off');
});
