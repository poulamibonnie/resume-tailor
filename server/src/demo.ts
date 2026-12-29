import type { Ai, ScoreInput, WriteInput } from './ai.ts';
import { allFacts } from './facts.ts';
import type { CheckResult, Draft, Gap, ParsedJob, ParsedResume, Profile, Requirement, ScoreResult } from './types.ts';

/** Canned replies for trying the app without Claude access. The files and text you add are not read. */

const REPORT = 'Automated the monthly billing report with a Node.js service, cutting preparation from 10 hours to 4 hours';
const MOVE = 'Moved 12 services to Docker and Kubernetes on AWS';
const HELP = 'Helped new engineers learn the codebase';
const SCREENS = 'Worked on Angular and TypeScript screens used by 300 support agents';

const RESUME: ParsedResume = {
  contact: { name: 'Alex Sample', email: 'alex@example.com', phone: '555-0100', location: 'Denver, CO', links: [] },
  summary: 'Software engineer with experience in Java services and Angular apps.',
  experiences: [
    { employer: 'Northwind Systems', title: 'Software Engineer', start: 'Jan 2022', end: 'Present', location: 'Denver, CO',
      bullets: ['Built Java and Spring Boot microservices for the order platform', REPORT, MOVE, HELP] },
    { employer: 'Contoso', title: 'Junior Developer', start: 'Jun 2019', end: 'Dec 2021', location: 'Boulder, CO',
      bullets: [SCREENS, 'Wrote REST APIs and SQL queries for customer accounts'] },
  ],
  education: ['B.S. Computer Science, State University, 2019'],
  certifications: [],
  skills: ['Java', 'Spring Boot', 'Node.js', 'TypeScript', 'JavaScript', 'Angular', 'HTML', 'CSS', 'SQL', 'REST', 'Docker', 'Kubernetes', 'AWS'],
  layout: { singleColumn: false, standardHeadings: true, noTables: true, readableDates: true },
};

const need = (text: string, level: Requirement['level'], group: string | null = null, kind: Requirement['kind'] = 'skill') => ({ text, group, kind, level });
const JOB: ParsedJob = {
  title: 'Software Engineer', company: null, minYears: 3,
  requirements: [
    need("Bachelor's degree in Computer Science or Engineering", 'required', 'education', 'qualification'),
    need('Advanced degree in Computer Science or Engineering', 'required', 'education', 'qualification'),
    need('Java', 'core'), need('Spring Boot', 'core'), need('Node.js', 'core'), need('Microservices', 'core'), need('REST', 'core'),
    need('Kafka', 'core', 'messaging'), need('RabbitMQ', 'core', 'messaging'),
    need('Angular', 'core'), need('SQL', 'core'), need('GitLab CI', 'core'), need('Docker', 'core'), need('Kubernetes', 'core'), need('AWS', 'core'),
    need('Agentic AI', 'core'), need('Technical writing', 'required'),
    need('Software-defined networking', 'preferred'),
    need('Legally authorized to work in the United States', 'eligibility'), need('At least 18 years of age', 'eligibility'), need('Travel', 'eligibility'),
  ],
};

export class DemoAi implements Ai {
  private delay: number;
  constructor(delay = 700) { this.delay = delay; }
  private wait = () => new Promise(r => setTimeout(r, this.delay));

  async parseResume() { await this.wait(); return structuredClone(RESUME); }
  async readJob() { await this.wait(); return structuredClone(JOB); }

  async match(p: Profile, _title: string, reqs: Requirement[]) {
    await this.wait();
    const facts = allFacts(p);
    const bullets = facts.filter(f => f.kind === 'bullet');
    return {
      titleMatch: 'same' as const,
      matches: reqs.map(r => {
        const word = r.text.toLowerCase();
        const hits = facts.filter(f => (r.text.startsWith("Bachelor's") ? f.kind === 'education' : f.text.toLowerCase().includes(word)));
        const strength = hits.some(f => f.kind !== 'skill') ? 'shown' as const : hits.length ? 'listed' as const : 'missing' as const;
        return { requirementId: r.id, factIds: hits.map(f => f.id), strength };
      }),
      bullets: bullets.map(b => ({ bulletId: b.id, achievement: true, hasX: b.text === REPORT, hasY: [REPORT, MOVE, SCREENS].includes(b.text), hasZ: b.text === REPORT })),
      gaps: [
        ...reqs.filter(r => r.text === 'Software-defined networking').map(r => ({ requirementId: r.id, bulletId: null, note: 'No networking experience on the resume', type: 'true_gap' as const })),
        ...bullets.filter(b => b.text === HELP).map(b => ({ requirementId: null, bulletId: b.id, note: 'No number of engineers or outcome', type: 'measure' as const })),
      ],
    };
  }

  async ask(_p: Profile, reqs: Requirement[], gaps: Gap[]) {
    await this.wait();
    return {
      questions: gaps.map(g => {
        const r = reqs.find(x => x.id === g.requirementId);
        return r
          ? { question: `Have you used ${r.text}? If so, where, and what came of it?`, quickReplies: ["I haven't used it"], gapId: g.id }
          : { question: 'You helped new engineers learn the codebase. About how many, and how often?', quickReplies: ["I don't remember"], gapId: g.id };
      }),
    };
  }

  async readAnswer(p: Profile, req: Requirement | null, _gap: Gap, answer: string) {
    await this.wait();
    const no = /^(no\b|i haven't|i don't)/i.test(answer.trim());
    return {
      confirmsRequirement: !no && !!req,
      skills: !no && req ? [req.text] : [],
      facts: no ? [] : [{ text: answer.trim(), experienceId: p.experiences[0]?.id ?? null }],
    };
  }

  async write({ profile: p, requirements, match, fix }: WriteInput) {
    await this.wait();
    const find = (text: string) => p.experiences.flatMap(e => e.bullets.map(b => ({ ...b, experienceId: e.id }))).find(b => b.text === text);
    const ids = (...names: string[]) => requirements.filter(r => names.includes(r.text)).map(r => r.id);
    const draft = (from: string, d: Omit<Draft, 'experienceId' | 'originalId' | 'factIds'>): Draft[] => {
      const b = find(from);
      return b ? [{ experienceId: b.experienceId, originalId: b.id, factIds: [b.id], ...d }] : [];
    };
    if (fix.length) {
      return { bullets: draft(HELP, { x: 'Helped new engineers learn the codebase', y: null, z: null, text: 'Helped new engineers get up to speed on the codebase', requirementIds: [], calculations: [] }) };
    }
    return {
      bullets: [
        ...draft(REPORT, {
          x: 'Cut monthly billing report preparation', y: '60%, from 10 hours to 4 hours', z: 'by automating it with a Node.js service',
          text: 'Cut monthly billing report preparation 60%, from 10 hours to 4 hours, by automating it with a Node.js service',
          requirementIds: ids('Node.js'), calculations: [{ inputs: [10, 4], result: 60, kind: 'percent_change' as const }],
        }),
        ...draft(MOVE, {
          x: 'Moved services to AWS', y: '12 services', z: 'by running them on Docker and Kubernetes',
          text: 'Moved 12 services to AWS by running them on Docker and Kubernetes', requirementIds: ids('Docker', 'Kubernetes', 'AWS'), calculations: [],
        }),
        // Invented on purpose, to show the fact check catching it and asking for a rewrite.
        ...draft(HELP, { x: 'Led onboarding', y: '25 engineers', z: null, text: 'Led onboarding for 25 engineers', requirementIds: [], calculations: [] }),
        ...p.answers.filter(a => a.experienceId && match.matches.some(m => m.factIds.includes(a.id))).map((a): Draft => ({
          experienceId: a.experienceId!, originalId: null, x: a.text, y: null, z: null, text: a.text, factIds: [a.id],
          requirementIds: match.matches.filter(m => m.factIds.includes(a.id)).map(m => m.requirementId), calculations: [],
        })),
      ],
    };
  }

  async check(_p: Profile, drafts: Draft[]): Promise<CheckResult> {
    await this.wait();
    return { results: drafts.map((_, index) => ({ index, unsupported: [], supported: true })) };
  }

  /** A simple word count, so the sample score reacts to changes. */
  async score({ requirements, resume, layout }: ScoreInput): Promise<ScoreResult> {
    await this.wait();
    const bullets = resume.jobs.flatMap(j => j.bullets);
    const worth = (r: Requirement) => {
      const has = (list: string[]) => list.some(s => s.toLowerCase().includes(r.text.toLowerCase()));
      return has(bullets) || (r.text.startsWith("Bachelor's") && resume.education.length) ? 1 : has(resume.skills) ? 0.5 : 0;
    };
    const rate = (list: Requirement[]) => {
      if (!list.length) return null;
      const best = new Map<string, number>();
      for (const r of list) best.set(r.group ?? r.id, Math.max(best.get(r.group ?? r.id) ?? 0, worth(r)));
      const met = [...best.values()].filter(Boolean).length;
      return { reason: `Your resume mentions ${met} of ${best.size}.`, score: ([...best.values()].reduce((a, b) => a + b, 0) / best.size) * 100 };
    };
    const measured = bullets.filter(b => /\d/.test(b)).length;
    const checks = Object.values(layout);
    const parts = {
      required: rate(requirements.filter(r => r.level === 'required' || r.level === 'core')),
      preferred: rate(requirements.filter(r => r.level === 'preferred')),
      experience: { reason: 'Your job titles match this role.', score: 100 },
      bullets: { reason: `${measured} of ${bullets.length} bullets include a number.`, score: bullets.length ? (measured / bullets.length) * 100 : 0 },
      format: { reason: checks.every(Boolean) ? 'The layout is easy to read.' : 'Part of the layout may be hard to read automatically.', score: (checks.filter(Boolean).length / checks.length) * 100 },
    };
    const weighed = ([[parts.required, 40], [parts.preferred, 15], [parts.experience, 15], [parts.bullets, 15], [parts.format, 15]] as const).filter(([p]) => p);
    return { ...parts, total: weighed.reduce((s, [p, w]) => s + p!.score * w, 0) / weighed.reduce((s, [, w]) => s + w, 0) };
  }
}
