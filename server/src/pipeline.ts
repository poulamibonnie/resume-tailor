import { randomUUID } from 'node:crypto';
import type { Ai, ResumeInput } from './ai.ts';
import { AppError } from './errors.ts';
import { checkDraft, numbersIn, unknownNumbers } from './facts.ts';
import { chooseGaps, cleanMatch, rescore } from './score.ts';
import type { Store } from './store.ts';
import type { Application, Bullet, Draft, Fact, Gap, Level, Profile, ProfileEdit } from './types.ts';

const newId = () => randomUUID().slice(0, 8);

export class Pipeline {
  private store: Store;
  private ai: Ai;
  private busy = new Set<string>();

  constructor(store: Store, ai: Ai) {
    this.store = store;
    this.ai = ai;
  }

  /** Work that was cut off when the server stopped becomes a retry, not an endless spinner. */
  recover() {
    const p = this.store.profile();
    if (p?.status === 'parsing') this.store.updateProfile({ ...p, status: 'failed', error: 'The server stopped while reading this resume. Please import it again.' });
    for (const a of this.store.applications()) {
      if (a.status === 'analyzing' || a.status === 'generating') this.fail(a, a.status, 'The server stopped during this step. Tap Retry to continue.');
    }
  }

  // ---------- Profile ----------

  importResume(input: ResumeInput): { profile: Profile; done: Promise<void> } {
    if (this.store.profile()?.status === 'parsing') throw new AppError('busy', 'A resume is already being read.', 409);
    const profile: Profile = {
      id: randomUUID(), status: 'parsing', error: null, contact: { name: '', email: null, phone: null, location: null, links: [] }, summary: null,
      experiences: [], education: [], certifications: [], skills: [], answers: [],
      layout: { singleColumn: true, standardHeadings: true, noTables: true, readableDates: true },
    };
    this.store.replaceProfile(profile);
    const done = this.ai.parseResume(input).then(r => {
      this.store.updateProfile({
        ...profile, ...r, status: 'needs_review', skills: unique(r.skills),
        experiences: r.experiences.map(e => ({ ...e, id: newId(), bullets: e.bullets.map(text => ({ id: newId(), text })) })),
      });
    }).catch(e => this.store.updateProfile({ ...profile, status: 'failed', error: message(e) }));
    return { profile, done };
  }

  saveProfile({ removedAnswerIds, ...edit }: ProfileEdit): Profile {
    const p = this.readyProfile();
    const used = new Set<string>();
    const idFor = (id: string) => { const ok = id && !used.has(id) ? id : newId(); used.add(ok); return ok; };
    const experiences = edit.experiences.map(e => ({ ...e, id: idFor(e.id), bullets: e.bullets.filter(b => b.text.trim()).map(b => ({ id: idFor(b.id), text: b.text.trim() })) }));
    const next: Profile = {
      ...p, ...edit, experiences, skills: unique(edit.skills),
      answers: p.answers.filter(a => !removedAnswerIds.includes(a.id)).filter(a => !a.experienceId || experiences.some(e => e.id === a.experienceId)),
    };
    this.store.updateProfile(next);
    return next;
  }

  confirmProfile(): Profile {
    const p = this.readyProfile();
    if (!p.contact.name.trim() || !p.experiences.length) throw new AppError('incomplete', 'Add your name and at least one job first.');
    const next: Profile = { ...p, status: 'confirmed' };
    this.store.updateProfile(next);
    return next;
  }

  private readyProfile(): Profile {
    const p = this.store.profile();
    if (!p || p.status === 'parsing' || p.status === 'failed') throw new AppError('no_profile', 'Import your resume first.', 409);
    return p;
  }

  // ---------- Applications ----------

  /** `id` comes from the phone, so a repeated tap returns the same application instead of paying twice. */
  createApplication(id: string, jobText: string): { app: Application; done: Promise<void> } {
    const existing = this.store.application(id);
    if (existing) return { app: existing, done: Promise.resolve() };
    const profile = this.readyProfile();
    if (profile.status !== 'confirmed') throw new AppError('not_confirmed', 'Review and confirm your profile first.', 409);
    const app: Application = {
      id, createdAt: new Date().toISOString(), status: 'analyzing', failedDuring: null, error: null, jobText, profile,
      job: null, requirements: [], initialMatch: null, match: null, gaps: null, bullets: null, scoreBefore: null, scoreNow: null,
    };
    this.store.addApplication(app);
    return { app, done: this.run(app, 'analyzing') };
  }

  retry(id: string) {
    const app = this.load(id);
    if (app.status !== 'failed' || !app.failedDuring) throw new AppError('not_failed', 'There is nothing to retry.', 409);
    return this.start(app, app.failedDuring);
  }

  generate(id: string) {
    const app = this.load(id);
    if (app.status !== 'needs_answers') throw new AppError('wrong_step', 'This application is not waiting for answers.', 409);
    app.gaps = app.gaps!.map(g => (g.status === 'open' ? { ...g, status: 'skipped' } : g));
    return this.start(app, 'generating');
  }

  private start(app: Application, stage: 'analyzing' | 'generating') {
    Object.assign(app, { status: stage, failedDuring: null, error: null });
    this.store.updateApplication(app);
    return { app, done: this.run(app, stage) };
  }

  private async run(app: Application, stage: 'analyzing' | 'generating') {
    try {
      if (stage === 'analyzing') await this.analyze(app);
      if (app.status === 'generating') await this.write(app);
    } catch (e) {
      this.fail(app, app.status === 'generating' ? 'generating' : 'analyzing', message(e));
    }
  }

  private fail(app: Application, during: 'analyzing' | 'generating', error: string) {
    this.store.updateApplication({ ...app, status: 'failed', failedDuring: during, error });
  }

  /** Each step saves its result, so a retry skips the steps that already worked. */
  private async analyze(app: Application) {
    if (!app.job) {
      const j = await this.ai.readJob(app.jobText);
      if (!j.requirements.some(r => r.level !== 'eligibility')) throw new AppError('no_requirements', 'No job requirements were found. Check that you pasted the full posting.', 422);
      app.job = { title: j.title, company: j.company, minYears: j.minYears };
      app.requirements = j.requirements.map((r, i) => ({ ...r, id: `r${i + 1}`, eligible: null }));
      this.store.updateApplication(app);
    }
    if (!app.match) {
      const scored = app.requirements.filter(r => r.level !== 'eligibility');
      const raw = await this.ai.match(app.profile, app.job.title, scored);
      app.match = cleanMatch(raw, scored, app.profile);
      app.initialMatch = structuredClone(app.match);
      rescore(app);
      this.store.updateApplication(app);
    }
    if (!app.gaps) {
      const gaps = chooseGaps(app);
      const open = gaps.filter(g => g.status === 'open');
      if (open.length) {
        const { questions } = await this.ai.ask(app.profile, app.requirements, open);
        for (const g of open) {
          const q = questions.find(x => x.gapId === g.id);
          if (q) Object.assign(g, { question: q.question, quickReplies: q.quickReplies.slice(0, 3) });
          else g.status = 'reported';
        }
      }
      app.gaps = gaps;
    }
    app.status = app.gaps.some(g => g.status === 'open') ? 'needs_answers' : 'generating';
    this.store.updateApplication(app);
  }

  async answer(id: string, gapId: string, answer: string | null): Promise<Application> {
    const find = (a: Application) => {
      const gap = a.gaps?.find(g => g.id === gapId);
      if (a.status !== 'needs_answers' || gap?.status !== 'open') throw new AppError('wrong_step', 'This question is no longer open.', 409);
      return gap;
    };
    const before = this.load(id);
    const asked = find(before);
    if (!answer?.trim()) {
      asked.status = 'skipped';
      this.store.updateApplication(before);
      return before;
    }
    if (this.busy.has(id)) throw new AppError('busy', 'Your last answer is still being saved.', 409);
    this.busy.add(id);
    try {
      const requirement = before.requirements.find(r => r.id === asked.requirementId) ?? null;
      const result = await this.ai.readAnswer(before.profile, requirement, asked, answer);
      const app = this.load(id); // It may have changed while the AI was reading.
      const gap = find(app);
      const home = app.profile.experiences.find(e => e.bullets.some(b => b.id === gap.bulletId));
      const original = home?.bullets.find(b => b.id === gap.bulletId)?.text ?? '';
      const known = new Set([...numbersIn(answer), ...numbersIn(original)]);
      const facts = result.facts
        .filter(f => f.text.trim() && numbersIn(f.text).every(n => known.has(n)))
        .map((f): Fact => ({
          id: newId(), kind: 'answer', text: f.text.trim(),
          experienceId: home?.id ?? (app.profile.experiences.some(e => e.id === f.experienceId) ? f.experienceId : null),
        }));
      const said = `${answer} ${gap.question} ${requirement?.text ?? ''}`.toLowerCase();
      const skills = result.confirmsRequirement || gap.bulletId ? result.skills.filter(s => s.trim() && said.includes(s.toLowerCase())) : [];
      const save = (p: Profile): Profile => ({ ...p, answers: [...p.answers, ...facts], skills: unique([...p.skills, ...skills]) });
      app.profile = save(app.profile);
      const m = app.match!.matches.find(x => x.requirementId === gap.requirementId);
      if (m && result.confirmsRequirement) {
        const ids = [...facts.map(f => f.id), ...skills.map(s => `skill:${app.profile.skills.find(x => x.toLowerCase() === s.toLowerCase())}`)];
        if (ids.length) {
          m.factIds = [...new Set([...m.factIds, ...ids])];
          if (facts.some(f => f.experienceId)) m.strength = 'shown';
          else if (m.strength === 'missing') m.strength = 'listed';
        }
      }
      const flags = app.match!.bullets.find(b => b.bulletId === gap.bulletId);
      if (flags && facts.length) {
        flags.hasX ||= result.adds.includes('x');
        flags.hasY ||= result.adds.includes('y');
        flags.hasZ ||= result.adds.includes('z');
      }
      Object.assign(gap, { status: 'answered', answer: answer.trim() });
      rescore(app);
      this.store.updateApplication(app);
      // Remember the answer for later applications, unless the master profile was replaced since.
      const master = this.store.profileById(app.profile.id);
      if (master) {
        const ids = new Set(master.experiences.map(e => e.id));
        this.store.updateProfile({ ...save(master), answers: [...master.answers, ...facts.filter(f => !f.experienceId || ids.has(f.experienceId))] });
      }
      return app;
    } finally {
      this.busy.delete(id);
    }
  }

  private async write(app: Application) {
    const p = app.profile;
    const originals = new Map(p.experiences.flatMap(e => e.bullets.map(b => [b.id, { text: b.text, experienceId: e.id }] as const)));
    const input = { profile: p, job: app.job!.title, requirements: app.requirements, match: app.match! };
    const seen = new Set<string>();
    const usable = (d: Draft) => {
      if (d.originalId === null) return true;
      if (originals.get(d.originalId)?.experienceId !== d.experienceId || seen.has(d.originalId)) return false;
      seen.add(d.originalId);
      return true;
    };
    const first = (await this.ai.write({ ...input, fix: [] })).bullets.filter(usable);
    const problems = await this.review(first, p);
    const results = first.map((draft, i) => ({ draft, problems: problems[i]! }));

    const failed = results.filter(r => r.problems.length);
    if (failed.length) {
      const again = (await this.ai.write({ ...input, fix: failed })).bullets;
      const pairs = failed.flatMap(r => {
        const i = again.findIndex(d => d.originalId === r.draft.originalId && d.experienceId === r.draft.experienceId);
        return i < 0 ? [] : [{ r, draft: again.splice(i, 1)[0]! }];
      });
      const second = await this.review(pairs.map(x => x.draft), p);
      pairs.forEach((x, i) => Object.assign(x.r, { draft: x.draft, problems: second[i] }));
    }

    const real = new Set(app.requirements.map(r => r.id));
    app.bullets = results
      .filter(r => !r.problems.length || r.draft.originalId) // A failed new bullet has nothing to fall back to.
      .map(({ draft, problems }): Bullet => ({
        ...draft, id: newId(), problems, requirementIds: draft.requirementIds.filter(id => real.has(id)),
        original: draft.originalId ? originals.get(draft.originalId)!.text : null,
        check: problems.length ? 'kept_original' : 'passed',
        decision: problems.length ? 'accepted' : 'pending', userText: null, warning: null,
      }));
    app.status = 'in_review';
    rescore(app);
    this.store.updateApplication(app);
  }

  /** Code checks first, then the AI check for whatever passed. */
  private async review(drafts: Draft[], p: Profile): Promise<string[][]> {
    const problems = drafts.map(d => checkDraft(d, p));
    const passed = drafts.map((d, i) => ({ d, i })).filter(x => !problems[x.i]!.length);
    if (passed.length) {
      const { results } = await this.ai.check(p, passed.map(x => x.d));
      passed.forEach((x, k) => {
        const r = results.find(o => o.index === k);
        if (!r?.supported || r.unsupported.length) problems[x.i] = [r?.unsupported.length ? `Not supported by your facts: ${r.unsupported.join('; ')}` : 'It could not be verified.'];
      });
    }
    return problems;
  }

  // ---------- Review ----------

  decide(id: string, bulletId: string, decision: 'accepted' | 'edited' | 'rejected', text?: string): Application {
    const app = this.reviewing(id);
    const b = app.bullets!.find(x => x.id === bulletId);
    if (!b || b.check !== 'passed') throw new AppError('not_found', 'That bullet cannot be changed.', 404);
    if (decision === 'edited' && !text?.trim()) throw new AppError('empty', 'Write some text, or reject the bullet.');
    b.decision = decision;
    b.userText = decision === 'edited' ? text!.trim() : null;
    const unknown = b.userText ? unknownNumbers(b.userText, app.profile).filter(n => !numbersIn(b.text).includes(n)) : [];
    b.warning = unknown.length ? `Not in your confirmed facts: ${unknown.join(', ')}. Make sure you can back it up.` : null;
    return this.finish(app);
  }

  acceptAll(id: string): Application {
    const app = this.reviewing(id);
    for (const b of app.bullets!) if (b.decision === 'pending') b.decision = 'accepted';
    return this.finish(app);
  }

  private reviewing(id: string) {
    const app = this.load(id);
    if (app.status !== 'in_review' && app.status !== 'exported') throw new AppError('wrong_step', 'This application is not ready for review.', 409);
    return app;
  }
  private finish(app: Application) {
    app.status = 'in_review';
    rescore(app);
    this.store.updateApplication(app);
    return app;
  }

  changeRequirement(id: string, requirementId: string, change: { level?: Level; eligible?: boolean | null }): Application {
    const app = this.load(id);
    if (app.status === 'analyzing' || app.status === 'generating') throw new AppError('busy', 'Wait for this step to finish.', 409);
    const r = app.requirements.find(x => x.id === requirementId);
    if (!r) throw new AppError('not_found', 'Requirement not found.', 404);
    // Options in one either/or group always share a level.
    if (change.level) for (const x of app.requirements) if (x === r || (r.group && x.group === r.group)) x.level = change.level;
    if (change.eligible !== undefined) r.eligible = change.eligible;
    rescore(app);
    this.store.updateApplication(app);
    return app;
  }

  /** The application to export. The user must have decided on every bullet. */
  forExport(id: string): Application {
    const app = this.reviewing(id);
    if (app.bullets!.some(b => b.decision === 'pending')) throw new AppError('pending', 'Accept, edit or reject every bullet first.', 409);
    return app;
  }
  markExported(app: Application) {
    this.store.updateApplication({ ...app, status: 'exported' });
  }

  load(id: string): Application {
    const app = this.store.application(id);
    if (!app) throw new AppError('not_found', 'Application not found.', 404);
    return app;
  }
}

function unique(list: string[]): string[] {
  const seen = new Set<string>();
  return list.map(s => s.trim()).filter(s => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
}

function message(e: unknown): string {
  if (e instanceof AppError) return e.message;
  // Log the type only. The message could contain resume text.
  console.error('Unexpected error:', e instanceof Error ? `${e.name} ${e.stack?.split('\n')[1]?.trim() ?? ''}` : typeof e);
  return 'Something went wrong on the server. Please retry.';
}
