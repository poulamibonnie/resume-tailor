import type { Calculation, Draft, Experience, Fact, Profile } from './types.ts';

/** Everything the user has confirmed, in one list. IDs stay stable between calls. */
export function allFacts(p: Profile): Fact[] {
  return [
    ...p.experiences.flatMap(e => e.bullets.map((b): Fact => ({ id: b.id, kind: 'bullet', text: b.text, experienceId: e.id }))),
    ...p.answers,
    ...p.skills.map((s): Fact => ({ id: `skill:${s}`, kind: 'skill', text: s, experienceId: null })),
    ...p.education.map((s, i): Fact => ({ id: `edu:${i}`, kind: 'education', text: s, experienceId: null })),
    ...p.certifications.map((s, i): Fact => ({ id: `cert:${i}`, kind: 'certification', text: s, experienceId: null })),
  ];
}

const WORDS: Record<string, string> = {
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', fifteen: '15', twenty: '20', thirty: '30', forty: '40', fifty: '50',
  hundred: '100', half: '50%', twice: '2', doubled: '2', double: '2', tripled: '3', triple: '3',
};
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, billion: 1e9 };

/** Numbers as comparable tokens: "60%", "$5000", "4". Skips names such as S3 and EC2. */
export function numbersIn(text: string): string[] {
  const t = text.toLowerCase().replace(/\b[a-z]+\b/g, w => WORDS[w] ?? w);
  const re = /(?<![a-z\d.])(\$\s?)?(\d[\d,]*(?:\.\d+)?)(?:\s?(k|mm|m|b|thousand|million|billion)\b)?(\s?%|\s?percent\b)?/g;
  return [...t.matchAll(re)].map(m => {
    const n = Number(m[2]!.replaceAll(',', '')) * (m[3] ? SCALE[m[3]]! : 1);
    return `${m[1] ? '$' : ''}${Number(n.toFixed(6))}${m[4] ? '%' : ''}`;
  });
}

const valueOf = (token: string) => Number(token.replace(/[$%]/g, ''));

export function calculationIsRight(c: Calculation): boolean {
  const [a, b] = c.inputs;
  if (a === undefined || b === undefined) return false;
  if (c.kind !== 'sum' && c.kind !== 'product' && c.inputs.length !== 2) return false;
  const actual =
    c.kind === 'percent_change' ? Math.abs((b - a) / a) * 100
    : c.kind === 'difference' ? Math.abs(a - b)
    : c.kind === 'ratio' ? Math.max(a / b, b / a)
    : c.kind === 'sum' ? c.inputs.reduce((s, n) => s + n, 0)
    : c.inputs.reduce((s, n) => s * n, 1);
  // Allow normal rounding: 58.33% may be written 58%, but not 60%.
  return Number.isFinite(actual) && Math.abs(actual - c.result) <= (Math.abs(actual) >= 10 ? 0.5 : 0.05);
}

const RANKS = /\b(?:senior|staff|principal|lead|manager|supervisor|director|chief|president|vp|ceo|cto|cfo|coo|founder|architect|head of)\b/g;
const CREDENTIAL = /\b(?:certifi|licen[cs]ed|accredit)/;
const MONTH = /(?<=\S\s)(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\b/g;
const hasPhrase = (text: string, phrase: string) =>
  new RegExp(`(?<![a-z0-9])${phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(text);

/** Titles, employers, dates and certifications the bullet claims but its job and cited facts do not. The AI check covers other wording. */
function wrongDetails(text: string, exp: Experience, known: Fact[], p: Profile): string[] {
  const problems: string[] = [];
  const lower = text.toLowerCase();
  const cited = known.map(f => f.text).join('\n').toLowerCase();
  const own = `${cited}\n${exp.title}\n${exp.employer}\n${exp.location ?? ''}\n${exp.start ?? ''}\n${exp.end ?? ''}`.toLowerCase();
  const isNew = (phrase: string) => !hasPhrase(own, phrase);

  if (p.experiences.some(e => e.employer.length > 2 && lower.includes(e.employer.toLowerCase()) && !own.includes(e.employer.toLowerCase()))
    || [...text.matchAll(/\bat ((?:[A-Z][\w&'-]*\s?)+)/g)].some(m => m[1]!.trim().split(/\s+/).some(isNew))) {
    problems.push('It names a different employer.');
  }
  const ranks = [...new Set(lower.match(RANKS) ?? [])].filter(isNew);
  if (ranks.length || p.experiences.some(e => e.title.trim() && hasPhrase(lower, e.title.trim()) && isNew(e.title.trim()))) {
    problems.push(`It claims a job title or level that is not in the profile for this job${ranks.length ? `: ${ranks.join(', ')}` : ''}.`);
  }
  if ((text.match(MONTH) ?? []).some(m => !new RegExp(`\\b${m.slice(0, 3).toLowerCase()}`).test(own))) problems.push('It gives a date that is not in the profile.');
  if (CREDENTIAL.test(lower) && !CREDENTIAL.test(cited) && !known.some(f => f.kind === 'certification')
    || p.certifications.some(c => c.trim() && hasPhrase(lower, c.trim()) && !hasPhrase(cited, c.trim()))) {
    problems.push('It claims a certification that is not in the cited facts.');
  }
  return problems;
}

/** Code checks for one drafted bullet. An empty list means it passed. */
export function checkDraft(d: Draft, p: Profile): string[] {
  const problems: string[] = [];
  const exp = p.experiences.find(e => e.id === d.experienceId);
  if (!exp) return ['It is attached to a job that is not in the profile.'];
  if (!d.text.trim()) return ['It is empty.'];

  const facts = new Map(allFacts(p).map(f => [f.id, f]));
  const cited = d.factIds.map(id => facts.get(id));
  if (!cited.length) problems.push('It cites no facts.');
  if (cited.some(f => !f)) problems.push('It cites a fact that does not exist.');
  const known = cited.filter(f => f !== undefined);
  if (known.some(f => f.experienceId && f.experienceId !== exp.id)) problems.push('It uses a fact from a different job.');
  if (known.some(f => f.kind === 'answer' && !f.experienceId)) problems.push('It uses an answer that does not say which job it was.');
  if (!problems.length && !known.some(f => f.experienceId === exp.id)) problems.push('It cites no fact from this job.');

  const allowed = new Set(known.flatMap(f => numbersIn(f.text)));
  const values = new Set([...allowed].map(valueOf));
  for (const c of d.calculations) {
    if (!c.inputs.every(n => values.has(n)) || !calculationIsRight(c)) continue;
    allowed.add(`${c.result}${c.kind === 'percent_change' ? '%' : ''}`);
    // Money in, money out: $10 to $4 is a $6 difference.
    if (c.kind !== 'percent_change' && c.kind !== 'ratio' && c.inputs.every(n => allowed.has(`$${n}`))) allowed.add(`$${c.result}`);
  }
  for (const n of new Set(numbersIn(d.text))) {
    if (!allowed.has(n)) problems.push(`The number ${n} is not in the cited facts.`);
  }

  return [...problems, ...wrongDetails(d.text, exp, known, p)];
}

/** Numbers in the user's own edit that no confirmed fact contains. */
export function unknownNumbers(text: string, p: Profile): string[] {
  const known = new Set(allFacts(p).flatMap(f => numbersIn(f.text)));
  return [...new Set(numbersIn(text))].filter(n => !known.has(n));
}
