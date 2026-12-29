import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculationIsRight, checkDraft, numbersIn } from '../src/facts.ts';
import { cleanScore, yearsWorked } from '../src/score.ts';
import type { Draft, Profile } from '../src/types.ts';

const profile: Profile = {
  id: 'p', status: 'confirmed', error: null, contact: { name: 'A', email: null, phone: null, location: null, links: [] }, summary: null,
  experiences: [
    { id: 'e1', employer: 'Northwind', title: 'Engineer', start: 'Jan 2022', end: 'Dec 2023', location: null, bullets: [{ id: 'b1', text: 'Cut reporting from 10 hours to 4 hours on EC2' }, { id: 'b3', text: 'Raised sales 20% and saved $5,000' }] },
    { id: 'e2', employer: 'Contoso', title: 'Junior', start: '2020', end: '2022', location: null, bullets: [{ id: 'b2', text: 'Supported 300 users' }] },
  ],
  education: [], certifications: [], skills: ['Java'], layout: { singleColumn: true, standardHeadings: true, noTables: true, readableDates: true }, answers: [],
};
const draft = (d: Partial<Draft>): Draft => ({ experienceId: 'e1', originalId: 'b1', x: 'x', y: null, z: null, text: '', factIds: ['b1'], requirementIds: [], calculations: [], ...d });
const calc = (inputs: number[], result: number) => ({ inputs, result, kind: 'percent_change' as const });

test('reads numbers but not product names', () => {
  assert.deepEqual(numbersIn('Used S3 and EC2 for 1,200 users, $2.5M, 15% and ten teams'), ['1200', '$2500000', '15%', '10']);
});

test('10 hours to 4 hours is 60%, not 65%', () => {
  assert.ok(calculationIsRight(calc([10, 4], 60)));
  assert.ok(!calculationIsRight(calc([10, 4], 65)));
  assert.deepEqual(checkDraft(draft({ text: 'Cut reporting time 60%', calculations: [calc([10, 4], 60)] }), profile), []);
  assert.equal(checkDraft(draft({ text: 'Cut reporting time 65%', calculations: [calc([10, 4], 65)] }), profile).length, 1);
});

test('rejects invented numbers, changed units and uncited facts', () => {
  assert.match(checkDraft(draft({ text: 'Cut reporting time for 25 teams' }), profile)[0]!, /25/);
  assert.match(checkDraft(draft({ text: 'Saved 20 hours', factIds: ['b3'] }), profile)[0]!, /20/);
  assert.match(checkDraft(draft({ text: 'Cut reporting time 80%', calculations: [calc([50, 10], 80)] }), profile)[0]!, /80%/);
  assert.match(checkDraft(draft({ text: 'Did work', factIds: [] }), profile)[0]!, /no facts/);
  assert.match(checkDraft(draft({ text: 'Did work', factIds: ['nope'] }), profile)[0]!, /does not exist/);
});

test('rejects facts and employers from another job', () => {
  assert.match(checkDraft(draft({ text: 'Supported 300 users', factIds: ['b2'] }), profile)[0]!, /different job/);
  assert.match(checkDraft(draft({ text: 'Cut reporting time at Contoso' }), profile)[0]!, /different employer/);
});

test('rejects titles, employers, dates and certifications the profile does not support', () => {
  const problems = (text: string, p = profile, factIds = ['b1']) => checkDraft(draft({ text, factIds }), p).join(' ');
  assert.match(problems('As Senior Director, cut reporting time'), /title or level.*senior, director/);
  assert.match(problems('Cut reporting time as Junior'), /title or level/);
  assert.match(problems('Cut reporting time at Google'), /different employer/);
  assert.match(problems('Cut reporting time in March'), /date/);
  assert.match(problems('Cut reporting time as a certified expert'), /certification/);
  const certified = { ...profile, certifications: ['AWS Developer'] };
  assert.match(problems('Cut reporting time with AWS Developer skills', certified), /certification/);
  assert.equal(problems('Cut reporting time as a certified AWS Developer', certified, ['b1', 'cert:0']), '');
  assert.equal(problems('Cut reporting time at Northwind as Engineer since January'), '');
  assert.equal(problems('Engineered faster reporting that may save hours'), '');
});

test('a bullet needs a fact from its own job', () => {
  const p: Profile = { ...profile, answers: [{ id: 'a1', kind: 'answer', text: 'Used Kafka', experienceId: null }, { id: 'a2', kind: 'answer', text: 'Used Kafka', experienceId: 'e1' }] };
  for (const experienceId of ['e1', 'e2']) assert.match(checkDraft(draft({ experienceId, text: 'Used Kafka', factIds: ['a1'] }), p)[0]!, /which job/);
  assert.match(checkDraft(draft({ text: 'Used Kafka', factIds: ['b1', 'a1'] }), p)[0]!, /which job/);
  assert.match(checkDraft(draft({ text: 'Used Java', factIds: ['skill:Java'] }), p)[0]!, /no fact from this job/);
  assert.deepEqual(checkDraft(draft({ text: 'Used Kafka', factIds: ['a2'] }), p), []);
});

test('keeps the AI score inside 0 to 100', () => {
  const part = (score: number) => ({ reason: 'why', score });
  const s = cleanScore({ required: part(140), preferred: null, experience: part(-5), bullets: part(66.6), format: part(100), total: 101 });
  assert.equal(s.total, 100);
  assert.deepEqual(s.components.map(c => c.value), [1, 0, 0.67, 1]);
  assert.equal(s.components[0]!.reason, 'why');
});

test('counts overlapping jobs once', () => {
  assert.equal(yearsWorked(profile.experiences), (47) / 12);
});
