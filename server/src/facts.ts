import type { Calculation, Draft, Fact, Profile } from './types.ts';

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

  const text = d.text.toLowerCase();
  for (const e of p.experiences) {
    if (e.employer.length > 2 && e.employer.toLowerCase() !== exp.employer.toLowerCase()
      && text.includes(e.employer.toLowerCase()) && !known.some(f => f.text.toLowerCase().includes(e.employer.toLowerCase()))) {
      problems.push('It names a different employer.');
    }
  }
  return problems;
}

/** Numbers in the user's own edit that no confirmed fact contains. */
export function unknownNumbers(text: string, p: Profile): string[] {
  const known = new Set(allFacts(p).flatMap(f => numbersIn(f.text)));
  return [...new Set(numbersIn(text))].filter(n => !known.has(n));
}
