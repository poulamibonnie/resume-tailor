import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import mammoth from 'mammoth';
import { ClaudeAi } from '../src/ai.ts';
import type { Ai } from '../src/ai.ts';
import { resetPassword } from '../src/auth.ts';
import { DemoAi } from '../src/demo.ts';
import { buildServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import type { Application, Profile } from '../src/types.ts';

const jobText = readFileSync(new URL('../../samples/jobs/software-engineer-full-stack.md', import.meta.url), 'utf8');

function setup(ai: Ai = new DemoAi(0)) {
  const store = new Store(':memory:');
  const server = buildServer({ store, ai: () => ai, accessCode: 'CODE', demo: true, limitUsd: 20 });
  let token: Promise<string> | undefined;
  const auth = async (path: 'signup' | 'login', email: string, password = 'long enough 1') => {
    const r = await server.inject({ method: 'POST', url: `/v1/auth/${path}`, payload: { email, password }, headers: { 'x-access-code': 'CODE' } });
    return { status: r.statusCode, body: r.json() };
  };
  const signUp = async (email: string): Promise<string> => (await auth('signup', email)).body.token;
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object | Buffer, code = 'CODE', as?: string) => {
    const r = await server.inject({ method, url: `/v1${url}`, payload, headers: { 'x-access-code': code, authorization: `Bearer ${as ?? await (token ??= signUp('owner@example.com'))}`, ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) } });
    return { status: r.statusCode, body: String(r.headers['content-type']).includes('json') ? r.json() : null, raw: r.rawPayload };
  };
  const until = async (id: string, ...want: string[]): Promise<Application> => {
    for (let i = 0; i < 300; i++) {
      const a = (await call('GET', `/applications/${id}`)).body as Application;
      if (want.includes(a.status)) return a;
      await new Promise(r => setTimeout(r, 5));
    }
    throw new Error(`never reached ${want}`);
  };
  const withProfile = async () => {
    assert.equal((await call('POST', '/resumes', { text: 'resume '.repeat(60) })).status, 202);
    for (let i = 0; i < 100 && store.profile()?.status === 'parsing'; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal((await call('POST', '/profile/confirm')).status, 200);
  };
  return { store, auth, signUp, call, until, withProfile };
}

test('full flow from resume to a readable DOCX', async () => {
  const { call, until, withProfile, store } = setup();
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  assert.equal((await call('POST', '/applications', { id, jobText })).status, 202); // A repeated tap.
  assert.equal(store.applications().length, 1);

  let a = await until(id, 'needs_answers', 'failed');
  assert.equal(a.error, null);
  const before = a.scoreBefore!.total;
  const open = a.gaps!.filter(g => g.status === 'open');
  assert.ok(open.length > 0 && open.length <= 8);
  assert.ok(a.gaps!.some(g => g.type === 'true_gap' && g.status === 'reported'));
  // A bachelor's meets the "bachelor's or advanced degree" group, so neither is asked about.
  const degree = a.requirements.filter(r => r.group === 'education').map(r => r.id);
  assert.ok(!a.gaps!.some(g => degree.includes(g.requirementId!)));
  assert.equal(open.filter(g => a.requirements.find(r => r.id === g.requirementId)?.group === 'messaging').length, 1);

  const kafka = open.find(g => g.question!.includes('Kafka'))!;
  a = (await call('POST', `/applications/${id}/answers`, { gapId: kafka.id, answer: 'Used Kafka to send order events between 6 services' })).body;
  assert.ok(a.scoreStale && a.scoreNow!.total === before, 'an answer alone does not change the score');
  const writing = a.gaps!.find(g => g.question?.includes('Technical writing'))!;
  a = (await call('POST', `/applications/${id}/answers`, { gapId: writing.id, answer: null })).body;
  assert.equal(a.gaps!.find(g => g.id === writing.id)!.status, 'skipped');

  await call('POST', `/applications/${id}/generate`);
  a = await until(id, 'in_review', 'failed');
  assert.equal(a.error, null);
  const texts = a.bullets!.map(b => b.text);
  assert.ok(texts.some(t => t.includes('60%')));
  assert.ok(texts.some(t => t.includes('Kafka')));
  assert.ok(!texts.some(t => t.includes('25 engineers')), 'the invented bullet was rewritten');
  assert.ok(a.scoreNow!.total > before && !a.scoreStale);

  assert.equal((await call('GET', `/applications/${id}/export?format=docx`)).status, 409); // Not reviewed yet.
  const report = a.bullets!.find(b => b.text.includes('60%'))!;
  a = (await call('PATCH', `/applications/${id}/bullets/${report.id}`, { decision: 'edited', text: 'Cut report time 75% with Node.js' })).body;
  assert.match(a.bullets!.find(b => b.id === report.id)!.warning!, /75%/);
  await call('PATCH', `/applications/${id}/bullets/${report.id}`, { decision: 'rejected' });
  await call('POST', `/applications/${id}/accept-all`);

  const file = await call('GET', `/applications/${id}/export?format=docx`);
  assert.equal(file.status, 200);
  const { value } = await mammoth.extractRawText({ buffer: file.raw });
  const order = ['Alex Sample', 'Summary', 'Skills', 'Experience', 'Northwind Systems', 'from 10 hours to 4 hours', 'Kafka to send order events', 'Contoso', 'Education', 'State University'].map(s => value.indexOf(s, s === 'Kafka to send order events' ? value.indexOf('Experience') : 0));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1]!)), `order ${order}`);
  assert.ok(!/authorized to work|18 years/i.test(value));
  assert.match((await call('GET', `/applications/${id}/export?format=html`)).raw.toString(), /<li>/);
  assert.equal((await call('GET', `/applications/${id}`)).body.status, 'exported');
});

test('changed levels need a new score and eligibility does not', async () => {
  const { call, until, withProfile } = setup();
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  let a = await until(id, 'needs_answers');
  const start = a.scoreNow!.total;
  const visa = a.requirements.find(r => r.level === 'eligibility')!;
  a = (await call('PATCH', `/applications/${id}/requirements/${visa.id}`, { eligible: false })).body;
  assert.ok(!a.scoreStale);
  const missing = a.requirements.find(r => r.text === 'Kafka')!;
  a = (await call('PATCH', `/applications/${id}/requirements/${missing.id}`, { level: 'preferred' })).body;
  assert.equal(a.requirements.find(r => r.text === 'RabbitMQ')!.level, 'preferred');
  assert.ok(a.scoreStale);
  a = (await call('POST', `/applications/${id}/score`)).body;
  assert.ok(!a.scoreStale);
  assert.notEqual(a.scoreNow!.total, start);
  assert.equal(a.scoreBefore!.total, a.scoreNow!.total, 'both are judged against the new levels');
});

test('the AI scores the resume that would be exported', async () => {
  const ai = new DemoAi(0);
  const seen: Parameters<Ai['score']>[0][] = [];
  const score = ai.score.bind(ai);
  let fail = false;
  ai.score = async input => { seen.push(structuredClone(input)); if (fail) throw new Error('offline'); return score(input); };
  const { call, until, withProfile } = setup(ai);
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  await until(id, 'needs_answers');
  assert.equal(seen.length, 1);
  fail = true;
  await call('POST', `/applications/${id}/generate`);
  let a = await until(id, 'in_review', 'failed');
  assert.equal(a.status, 'in_review', 'a failed score does not hold back finished bullets');
  assert.ok(a.scoreStale);
  fail = false;
  a = (await call('POST', `/applications/${id}/score`)).body;
  assert.ok(!a.scoreStale);
  assert.equal(seen.at(-1)!.reference!.score.total, a.scoreBefore!.total);
  const b = a.bullets!.find(x => x.text.includes('60%'))!;
  a = (await call('PATCH', `/applications/${id}/bullets/${b.id}`, { decision: 'accepted' })).body;
  assert.ok(!a.scoreStale, 'accepting changes nothing in the resume');
  a = (await call('PATCH', `/applications/${id}/bullets/${b.id}`, { decision: 'edited', text: 'My own words' })).body;
  assert.ok(a.scoreStale);
  await call('POST', `/applications/${id}/score`);
  const sent = JSON.stringify(seen.at(-1)!.resume);
  assert.ok(sent.includes('My own words') && !sent.includes('60%'));
});

test('an eligibility item is compared with the facts before it is scored', async () => {
  const ai = new DemoAi(0);
  const readJob = ai.readJob.bind(ai), match = ai.match.bind(ai);
  const sent: string[][] = [];
  ai.readJob = async () => { const j = await readJob(); j.requirements.find(r => r.text === 'Java')!.level = 'eligibility'; return j; };
  let fail = false;
  ai.match = (p, t, reqs) => { sent.push(reqs.map(r => r.text)); if (fail) throw new Error('offline'); return match(p, t, reqs); };
  const { call, until, withProfile } = setup(ai);
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  const java = (await until(id, 'needs_answers')).requirements.find(r => r.text === 'Java')!;
  const change = (level: string) => call('PATCH', `/applications/${id}/requirements/${java.id}`, { level });
  assert.ok(!sent[0]!.includes('Java'));
  fail = true;
  assert.equal((await change('core')).status, 500);
  assert.equal((await call('GET', `/applications/${id}`)).body.requirements.find((r: { id: string }) => r.id === java.id).level, 'eligibility');
  fail = false;
  const a = (await change('core')).body as Application;
  assert.equal(a.match!.matches.find(m => m.requirementId === java.id)!.strength, 'shown');
  await change('preferred');
  assert.deepEqual(sent.slice(1), [['Java'], ['Java']], 'only the failed try and one more, with nothing else sent');
});

test('unexpected errors are logged without their message', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const ai = new DemoAi(0);
  ai.readJob = async () => { throw new Error('first line\nprivate resume text\n    at private place'); };
  const { call, until, withProfile } = setup(ai);
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  await until(id, 'failed');
  const logged = log.mock.calls.map(c => c.arguments.join(' ')).join();
  assert.match(logged, /Error at flow\.test\.ts:\d+/);
  assert.ok(!/private|first line/.test(logged));
});

test('retry runs only the failed step', async () => {
  const ai = new DemoAi(0);
  let reads = 0, matches = 0;
  const readJob = ai.readJob.bind(ai), match = ai.match.bind(ai);
  ai.readJob = () => { reads++; return readJob(); };
  ai.match = (...args) => { if (++matches === 1) throw new Error('secret resume text'); return match(...args); };
  const { call, until, withProfile } = setup(ai);
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  const a = await until(id, 'failed');
  assert.ok(!a.error!.includes('secret'));
  await call('POST', `/applications/${id}/retry`);
  await until(id, 'needs_answers');
  assert.deepEqual([reads, matches], [1, 2]);
});

test('drops numbers the user never said', async () => {
  const ai = new DemoAi(0);
  ai.readAnswer = async (p) => ({ confirmsRequirement: true, skills: ['Kafka', 'Terraform'], facts: [{ text: 'Used Kafka for 900 services', experienceId: p.experiences[0]!.id }] });
  const { call, until, withProfile, store } = setup(ai);
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  const gap = (await until(id, 'needs_answers')).gaps!.find(g => g.question?.includes('Kafka'))!;
  await call('POST', `/applications/${id}/answers`, { gapId: gap.id, answer: 'Yes, at Northwind' });
  const p = store.profile() as Profile;
  assert.equal(p.answers.length, 0);
  assert.ok(p.skills.includes('Kafka') && !p.skills.includes('Terraform'));
});

test('a bullet that fails twice keeps the original', async () => {
  const ai = new DemoAi(0);
  ai.check = async (_p, d) => ({ results: d.map((_, index) => ({ index, unsupported: ['led'], supported: false })) });
  const { call, until, withProfile } = setup(ai);
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  await until(id, 'needs_answers');
  await call('POST', `/applications/${id}/generate`);
  const a = await until(id, 'in_review');
  assert.ok(a.bullets!.length && a.bullets!.every(b => b.check === 'kept_original'));
  await call('GET', `/applications/${id}/export?format=docx`);
  const html = (await call('GET', `/applications/${id}/export?format=html`)).raw.toString();
  assert.ok(html.includes('Helped new engineers learn the codebase'));
});

test('access code, bad files and deletion', async () => {
  const { call, withProfile, store } = setup();
  await withProfile();
  assert.equal((await call('POST', '/resumes', Buffer.from('MZ not a resume'))).body.code, 'file_type');
  assert.equal((await call('POST', '/resumes', Buffer.from('PK\x03\x04 broken'))).body.code, 'unreadable');
  await call('DELETE', '/profile');
  assert.equal(store.profile(), null);
  assert.deepEqual((await call('GET', '/profile')).body, { profile: null });
  for (let i = 0; i < 10; i++) assert.equal((await call('GET', '/profile', undefined, 'nope')).status, 401);
  assert.equal((await call('GET', '/profile')).status, 429);
});

test('the spending limit stops AI calls before they are made', async () => {
  const store = new Store(':memory:');
  store.logCall({ stage: 'write', model: 'm', promptVersion: '1', input: 1, output: 1, cost: 20, ms: 1 });
  await assert.rejects(new ClaudeAi(store, 20).readJob('job'), { code: 'spending_limit' });
});

test('accounts keep their data apart', async () => {
  const { call, signUp, until, withProfile } = setup();
  await withProfile();
  const id = randomUUID();
  await call('POST', '/applications', { id, jobText });
  await until(id, 'needs_answers');
  const other = await signUp('other@example.com');
  const asOther = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: object) => call(method, url, body, 'CODE', other);
  assert.deepEqual((await asOther('GET', '/profile')).body, { profile: null });
  assert.deepEqual((await asOther('GET', '/applications')).body, []);
  assert.equal((await asOther('GET', `/applications/${id}`)).status, 404);
  assert.equal((await asOther('GET', `/applications/${id}/export?format=html`)).status, 404);
  assert.equal((await asOther('POST', `/applications/${id}/generate`)).status, 404);
  await asOther('DELETE', `/applications/${id}`);
  await asOther('DELETE', '/profile');
  assert.equal((await call('GET', `/applications/${id}`)).status, 200);
  assert.equal((await call('GET', '/profile')).body.profile.status, 'confirmed');
});

test('every route except status, sign-up and sign-in needs a session', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/status', undefined, 'CODE', '')).status, 200);
  for (const [method, url] of [['GET', '/profile'], ['PUT', '/profile'], ['DELETE', '/profile'], ['POST', '/profile/confirm'], ['POST', '/resumes'], ['GET', '/applications'], ['POST', '/applications'],
    ['GET', '/applications/x'], ['DELETE', '/applications/x'], ['POST', '/applications/x/answers'], ['POST', '/applications/x/generate'], ['POST', '/applications/x/retry'], ['PATCH', '/applications/x/requirements/y'],
    ['PATCH', '/applications/x/bullets/y'], ['POST', '/applications/x/accept-all'], ['POST', '/applications/x/score'], ['GET', '/applications/x/export'], ['POST', '/auth/logout'], ['POST', '/auth/google/link'], ['GET', '/account']] as const) {
    const r = await call(method, url, undefined, 'CODE', 'made-up');
    assert.deepEqual([r.status, r.body.code], [401, 'signed_out'], `${method} ${url}`);
  }
});

test('sign up, sign in, sign out and reset', async () => {
  const { store, auth, call } = setup();
  assert.equal((await auth('signup', 'not an email')).body.code, 'email');
  assert.equal((await auth('signup', 'a@example.com', 'short')).body.code, 'password');
  const first = await auth('signup', ' A@Example.com ');
  assert.equal(first.status, 201);
  assert.equal(first.body.email, 'a@example.com');
  assert.equal((await auth('signup', 'a@example.com')).status, 409);
  const wrong = await auth('login', 'a@example.com', 'wrong password');
  const unknown = await auth('login', 'nobody@example.com');
  assert.deepEqual([wrong.status, wrong.body], [401, unknown.body]);
  const second = (await auth('login', 'A@example.com')).body.token;
  assert.equal((await call('POST', '/auth/logout', undefined, 'CODE', second)).status, 200);
  assert.equal((await call('GET', '/profile', undefined, 'CODE', second)).status, 401);
  assert.equal((await call('GET', '/profile', undefined, 'CODE', first.body.token)).status, 200);
  await resetPassword(store, 'a@example.com', 'a brand new one');
  assert.equal((await call('GET', '/profile', undefined, 'CODE', first.body.token)).status, 401);
  assert.equal((await auth('login', 'a@example.com')).status, 401);
  assert.equal((await auth('login', 'a@example.com', 'a brand new one')).status, 200);
});

test('password guesses are limited, even when sent together', async () => {
  const { auth, signUp } = setup();
  await signUp('a@example.com');
  const tries = await Promise.all(Array.from({ length: 14 }, () => auth('login', 'a@example.com', 'wrong password')));
  assert.equal(tries.filter(r => r.status === 401).length, 10);
  assert.equal((await auth('login', 'a@example.com')).status, 429);
});

test('sessions expire, data from before accounts goes to the first one, and spending is shared', async () => {
  const store = new Store(':memory:');
  store.addSession('old', 'me', '2020-01-01T00:00:00.000Z');
  assert.equal(store.sessionUser('old'), null);
  assert.equal(store.addUser('a@example.com', 'x')!.id, store.userId);
  const b = store.addUser('b@example.com', 'x')!;
  assert.notEqual(b.id, store.userId);
  store.forUser(b.id).logCall({ stage: 'write', model: 'm', promptVersion: '1', input: 1, output: 1, cost: 20, ms: 1 });
  await assert.rejects(new ClaudeAi(store, 20).readJob('job'), { code: 'spending_limit' });
});
