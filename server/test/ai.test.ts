import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { ClaudeAi } from '../src/ai.ts';
import { Store } from '../src/store.ts';
import { DemoAi } from '../src/demo.ts';
import type { Profile, Requirement } from '../src/types.ts';

// A local stand-in for the Claude API. No request leaves this PC and nothing is billed.
type Reply = { http?: number; stop?: string; body?: unknown };
let replies: Reply[] = [];
let requests: any[] = [];
const fake = createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; }).on('end', () => {
    requests.push(JSON.parse(raw));
    const r = replies.shift() ?? {};
    res.writeHead(r.http ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r.http ? { type: 'error', error: { type: 'authentication_error', message: 'no' } } : {
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: r.stop ?? 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}) }], usage: { input_tokens: 1000, output_tokens: 1000 },
    }));
  });
});
before(async () => {
  await new Promise<void>(r => fake.listen(0, '127.0.0.1', r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = 'test-only';
});
after(() => { fake.close(); fake.closeAllConnections(); });
const make = (...r: Reply[]) => { replies = r; requests = []; const store = new Store(':memory:'); return { store, ai: new ClaudeAi(store, 20) }; };

test('sends the model, effort and a strict schema, and records the cost', async () => {
  const job = await new DemoAi(0).readJob();
  const { ai, store } = make({ body: job });
  assert.deepEqual(await ai.readJob('posting'), job);
  const q = requests[0];
  assert.equal(q.model, 'claude-opus-5-6');
  assert.equal(q.output_config.effort, 'low');
  assert.equal(q.output_config.format.type, 'json_schema');
  assert.equal(q.output_config.format.schema.additionalProperties, false);
  assert.ok(Math.abs(store.spentThisMonth() - 0.024) < 1e-9);
});

test('retries cut-off or invalid output once, and still records its cost', async () => {
  const job = await new DemoAi(0).readJob();
  const ok = make({ stop: 'max_tokens', body: '{"title":' }, { body: job });
  await ok.ai.readJob('posting');
  assert.ok(Math.abs(ok.store.spentThisMonth() - 0.048) < 1e-9);
  const bad = make({ stop: 'schema_enforcement_failed' }, { body: { title: 'only' } });
  await assert.rejects(bad.ai.readJob('posting'), { code: 'ai_output', retryable: true });
});

test('does not retry a refusal, and explains a rejected key', async () => {
  await assert.rejects(make({ stop: 'refusal' }).ai.readJob('posting'), { code: 'ai_refused' });
  assert.equal(requests.length, 1);
  await assert.rejects(make({ http: 401 }).ai.readJob('posting'), { code: 'ai_setup' });
});

test('every schema keeps to what the API accepts', async () => {
  const demo = new DemoAi(0);
  const r = await demo.parseResume();
  const p: Profile = { id: 'p', status: 'confirmed', error: null, answers: [], ...r, experiences: r.experiences.map((e, i) => ({ ...e, id: `e${i}`, bullets: e.bullets.map((text, k) => ({ id: `b${i}${k}`, text })) })) };
  const req: Requirement = { id: 'r1', text: 'Java', group: null, kind: 'skill', level: 'core', eligible: null };
  const visa: Requirement = { ...req, id: 'r2', text: 'Work authorization', level: 'eligibility' };
  const gap = { id: 'g1', type: 'skill' as const, requirementId: 'r1', bulletId: null, note: '', points: 1, question: 'q', quickReplies: [], answer: null, status: 'open' as const };
  const match = await demo.match(p, 't', [req]);
  const resume = { name: 'Alex Sample', contact: 'alex@example.com', summary: null, skills: ['Java'], jobs: [], education: [], certifications: [] };
  const input = { job: { title: 't', minYears: null }, requirements: [req, visa], resume, years: 3, layout: r.layout, reference: null };
  const score = await demo.score(input);
  const { ai } = make({ body: r }, { body: match }, { body: { questions: [] } }, { body: { confirmsRequirement: false, skills: [], facts: [] } }, { body: { bullets: [] } }, { body: { results: [] } }, { body: score });
  await ai.parseResume({ kind: 'pdf', base64: 'JVBERi0=' });
  await ai.match(p, 't', [req, visa]);
  await ai.ask(p, [req], [gap]);
  await ai.readAnswer(p, req, gap, 'a');
  await ai.write({ profile: p, job: 't', requirements: [req, visa], match, fix: [] });
  await ai.check(p, []);
  await ai.score(input);
  assert.equal(requests.length, 7);
  assert.ok(!/Alex Sample|alex@/.test(JSON.stringify(requests[6])), 'scoring does not need to know who it is');
  assert.equal(requests[0].messages[0].content[0].type, 'document');
  assert.ok(!JSON.stringify(requests).includes('Work authorization'), 'eligibility items are not used for writing or scoring');
  const walk = (s: any): void => {
    if (!s || typeof s !== 'object') return;
    assert.ok(!('nullable' in s));
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); }
    Object.values(s).forEach(walk);
  };
  for (const q of requests) walk(q.output_config.format.schema);
});
