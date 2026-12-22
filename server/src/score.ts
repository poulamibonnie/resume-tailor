import { allFacts } from './facts.ts';
import type { Application, Bullet, Experience, Gap, MatchResult, Profile, Requirement, Score, Strength } from './types.ts';

const VALUE: Record<Strength, number> = { shown: 1, listed: 0.5, missing: 0 };
const TITLE = { same: 1, related: 0.5, different: 0 };
const WEIGHT = { required: 40, preferred: 15, experience: 15, xyz: 15, format: 15 };
export const MAX_QUESTIONS = 8;
/** Keep room for questions about missing results and numbers, which score little but improve bullets most. */
const MAX_REQUIREMENT_QUESTIONS = 5;

const tier = (r: Requirement) => (r.level === 'eligibility' ? null : r.level === 'preferred' ? 'preferred' : 'required');
const average = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;

function groups(reqs: Requirement[], which: 'required' | 'preferred'): Requirement[][] {
  const map = new Map<string, Requirement[]>();
  for (const r of reqs) {
    if (tier(r) !== which) continue;
    const key = r.group ? `g:${r.group}` : r.id;
    map.set(key, [...(map.get(key) ?? []), r]);
  }
  return [...map.values()];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function monthIndex(s: string | null, now: Date, isEnd: boolean): number | null {
  if (!s || /present|current|now|today/i.test(s)) return isEnd && s ? now.getFullYear() * 12 + now.getMonth() : null;
  const year = s.match(/(?:19|20)\d{2}/);
  if (!year) return null;
  const named = MONTHS.findIndex(m => s.toLowerCase().includes(m));
  const numeric = s.match(/(?:^|\D)(0?[1-9]|1[0-2])[/-](?:19|20)\d{2}/) ?? s.match(/(?:19|20)\d{2}[/-](0?[1-9]|1[0-2])(?!\d)/);
  const month = named >= 0 ? named : numeric ? Number(numeric[1]) - 1 : 0;
  return Number(year[0]) * 12 + month;
}

/** Years worked, counting overlapping jobs once. */
export function yearsWorked(exps: Experience[], now = new Date()): number {
  const spans = exps
    .map(e => [monthIndex(e.start, now, false), monthIndex(e.end, now, true)] as const)
    .filter((s): s is readonly [number, number] => s[0] !== null && s[1] !== null && s[1] >= s[0])
    .sort((a, b) => a[0] - b[0]);
  let months = 0, until = -Infinity;
  for (const [from, to] of spans) {
    months += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return months / 12;
}

function compute(app: Application, strength: (r: Requirement) => Strength, match: MatchResult, xyz: number[], format: number): Score {
  const parts: Score['components'] = [];
  const add = (name: string, weight: number, value: number) => parts.push({ name, weight, value });
  for (const [which, name] of [['required', 'Required and core skills'], ['preferred', 'Preferred skills']] as const) {
    const g = groups(app.requirements, which);
    if (g.length) add(name, WEIGHT[which], average(g.map(rs => Math.max(...rs.map(r => VALUE[strength(r)])))));
  }
  const title = TITLE[match.titleMatch];
  const min = app.job?.minYears;
  add('Title and experience', WEIGHT.experience, min ? average([title, Math.min(1, yearsWorked(app.profile.experiences) / min)]) : title);
  if (xyz.length) add('XYZ bullets', WEIGHT.xyz, average(xyz));
  add('Readable format', WEIGHT.format, format);
  const total = parts.reduce((s, c) => s + c.weight * c.value, 0) / parts.reduce((s, c) => s + c.weight, 0);
  return { total: Math.round(total * 100), components: parts };
}

const strengthFrom = (m: MatchResult) => (r: Requirement) => m.matches.find(x => x.requirementId === r.id)?.strength ?? 'missing';
const xyzFrom = (m: MatchResult) => m.bullets.filter(b => b.achievement).map(b => average([+b.hasX, +b.hasY, +b.hasZ]));
const layoutShare = (p: Profile) => average(Object.values(p.layout).map(Number));

/** The text that will be exported for a bullet, or null when it is left out. */
export function finalText(b: Bullet): string | null {
  if (b.check === 'kept_original' || b.decision === 'rejected') return b.original;
  return b.decision === 'edited' ? b.userText : b.text;
}
const usesNewText = (b: Bullet) => b.check === 'passed' && b.decision !== 'rejected';

export function rescore(app: Application): void {
  if (!app.initialMatch || !app.match) return;
  const match = app.match;
  app.scoreBefore = compute(app, strengthFrom(app.initialMatch), app.initialMatch, xyzFrom(app.initialMatch), layoutShare(app.profile));
  if (!app.bullets) {
    app.scoreNow = compute(app, strengthFrom(match), match, xyzFrom(match), layoutShare(app.profile));
    return;
  }
  // Score the resume that will actually be exported, not what the user told us in chat.
  const rewritten = app.bullets.filter(usesNewText);
  const replaced = new Set(rewritten.map(b => b.originalId).filter(id => id !== null));
  const facts = new Map(allFacts(app.profile).map(f => [f.id, f]));
  const strength = (r: Requirement): Strength => {
    const ids = match.matches.find(m => m.requirementId === r.id)?.factIds ?? [];
    const known = ids.map(id => facts.get(id)).filter(f => f !== undefined);
    if (known.some(f => f.kind === 'bullet' && !replaced.has(f.id))) return 'shown';
    if (rewritten.some(b => b.requirementIds.includes(r.id) && b.factIds.some(id => ids.includes(id)))) return 'shown';
    if (r.kind === 'qualification' && known.some(f => f.kind === 'education' || f.kind === 'certification')) return 'shown';
    return known.some(f => f.kind === 'skill') ? 'listed' : 'missing';
  };
  const xyz = [
    ...match.bullets.filter(b => b.achievement && !replaced.has(b.bulletId)).map(b => {
      const first = app.initialMatch!.bullets.find(i => i.bulletId === b.bulletId) ?? b;
      return average([+first.hasX, +first.hasY, +first.hasZ]);
    }),
    ...rewritten.map(b => average([b.x, b.y, b.z].map(v => (v ? 1 : 0)))),
  ];
  app.scoreNow = compute(app, strength, match, xyz, 1);
}

/** Drops anything in the AI's match that does not point at a real requirement, fact or bullet. */
export function cleanMatch(raw: MatchResult, reqs: Requirement[], p: Profile): MatchResult {
  const facts = new Map(allFacts(p).map(f => [f.id, f]));
  const bulletIds = new Set(p.experiences.flatMap(e => e.bullets.map(b => b.id)));
  return {
    titleMatch: raw.titleMatch,
    matches: reqs.map(r => {
      const m = raw.matches.find(x => x.requirementId === r.id);
      const factIds = [...new Set((m?.factIds ?? []).filter(id => facts.has(id)))];
      const kinds = factIds.map(id => facts.get(id)!.kind);
      const proven = kinds.some(k => k === 'bullet' || k === 'answer' || (r.kind === 'qualification' && k !== 'skill'));
      const strength: Strength = !m || m.strength === 'missing' || !factIds.length ? 'missing' : m.strength === 'shown' && proven ? 'shown' : 'listed';
      return { requirementId: r.id, factIds: strength === 'missing' ? [] : factIds, strength };
    }),
    bullets: raw.bullets.filter((b, i, all) => bulletIds.has(b.bulletId) && all.findIndex(o => o.bulletId === b.bulletId) === i),
    gaps: raw.gaps.filter(g => reqs.some(r => r.id === g.requirementId) || bulletIds.has(g.bulletId ?? '')),
  };
}

/** Ranks gaps by the points they could add and picks the ones worth asking about. */
export function chooseGaps(app: Application): Gap[] {
  const match = app.match!;
  const strength = strengthFrom(match);
  const weights = app.scoreBefore!.components.reduce((s, c) => s + c.weight, 0);
  const make = (g: Partial<Gap> & Pick<Gap, 'type' | 'points' | 'note'>, i: number): Gap => ({
    id: `g${i + 1}`, requirementId: null, bulletId: null, question: null, quickReplies: [], answer: null,
    status: g.type === 'true_gap' ? 'reported' : 'open', ...g,
  });

  const needs: (Partial<Gap> & Pick<Gap, 'type' | 'points' | 'note'>)[] = [];
  for (const which of ['required', 'preferred'] as const) {
    const all = groups(app.requirements, which);
    for (const rs of all) {
      const best = Math.max(...rs.map(r => VALUE[strength(r)]));
      if (best === 1) continue;
      const found = match.gaps.filter(g => rs.some(r => r.id === g.requirementId));
      const askable = found.find(g => g.type !== 'true_gap');
      const real = found.length > 0 && !askable;
      const r = rs.find(x => x.id === (askable ?? found[0])?.requirementId) ?? rs[0]!;
      needs.push({
        type: real ? 'true_gap' : 'skill',
        requirementId: r.id,
        note: (askable ?? found[0])?.note ?? rs.map(x => x.text).join(' or '),
        points: ((100 * WEIGHT[which]) / weights) * ((1 - best) / all.length),
      });
    }
  }
  const achievements = match.bullets.filter(b => b.achievement).length || 1;
  const improve = match.gaps
    .filter(g => g.bulletId && ['result', 'measure', 'method'].includes(g.type))
    .filter((g, i, all) => all.findIndex(o => o.bulletId === g.bulletId) === i)
    .map(g => ({ type: g.type, bulletId: g.bulletId, note: g.note, points: (100 * WEIGHT.xyz) / weights / 3 / achievements }));

  const byPoints = (a: { points: number }, b: { points: number }) => b.points - a.points;
  const skills = needs.filter(n => n.type !== 'true_gap').sort(byPoints);
  const firstSkills = skills.slice(0, Math.max(MAX_REQUIREMENT_QUESTIONS, MAX_QUESTIONS - improve.length));
  const ask = [...firstSkills, ...improve.slice(0, MAX_QUESTIONS - firstSkills.length)].sort(byPoints);
  const notAsked = skills.slice(firstSkills.length).map(n => ({ ...n, status: 'reported' as const }));
  return [...ask, ...needs.filter(n => n.type === 'true_gap'), ...notAsked].map(make);
}
