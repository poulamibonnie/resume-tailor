import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type { FastifyRequest } from 'fastify';
import mammoth from 'mammoth';
import { z } from 'zod';
import type { Ai, ResumeInput } from './ai.ts';
import { confirmPassword, signIn, signOut, signUp, userForToken } from './auth.ts';
import { AppError } from './errors.ts';
import { buildResume, toDocx, toHtml } from './export.ts';
import type { GoogleSignIn } from './google.ts';
import { Pipeline } from './pipeline.ts';
import type { Store } from './store.ts';
import { Level } from './types.ts';
import type { Application, ApplicationSummary, ServerStatus } from './types.ts';

const MAX_FILE = 10 * 1024 * 1024;
const text = (max: number) => z.string().trim().max(max);
const optional = text(500).nullable();
const ProfileEdit = z.object({
  contact: z.object({ name: text(200), email: optional, phone: optional, location: optional, links: z.array(text(500)).max(20) }),
  summary: text(3000).nullable(),
  experiences: z.array(z.object({
    id: z.string().max(40), employer: text(300), title: text(300), start: optional, end: optional, location: optional,
    bullets: z.array(z.object({ id: z.string().max(40), text: text(2000) })).max(60),
  })).max(40),
  education: z.array(text(500)).max(30),
  certifications: z.array(text(500)).max(50),
  skills: z.array(text(200)).max(200),
  removedAnswerIds: z.array(z.string()),
});
const Id = z.object({ id: z.string().max(64) });

export async function readResumeFile(file: Buffer): Promise<ResumeInput> {
  // Trust the file's contents, not its name.
  if (file.subarray(0, 5).toString('latin1') === '%PDF-') return { kind: 'pdf', base64: file.toString('base64') };
  if (file.readUInt32BE(0) === 0x504b0304) {
    try {
      // HTML keeps headings and tables visible to the AI. Pictures are left out.
      const { value } = await mammoth.convertToHtml({ buffer: file }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) });
      if (value.replace(/<[^>]+>/g, '').trim().length >= 200) return { kind: 'text', text: value };
    } catch { /* not a Word file */ }
    throw new AppError('unreadable', 'No text was found in that Word file. Try a PDF, or paste the text.', 422);
  }
  throw new AppError('file_type', 'Choose a PDF or DOCX file.', 415);
}

export function buildServer(o: { store: Store; ai: (store: Store) => Ai; accessCode: string; demo: boolean; limitUsd: number; google?: GoogleSignIn | null }) {
  const { store } = o;
  type User = { store: Store; pipeline: Pipeline };
  // One pipeline per user, kept because it remembers which answers are still being read.
  const users = new Map<string, User>();
  const userFor = (userId: string): User => {
    let u = users.get(userId);
    if (!u) {
      const own = store.forUser(userId);
      users.set(userId, u = { store: own, pipeline: new Pipeline(own, o.ai(own)) });
    }
    return u;
  };
  for (const userId of store.userIds()) userFor(userId).pipeline.recover();
  const signedIn = new WeakMap<FastifyRequest, User>();
  const me = (req: FastifyRequest) => signedIn.get(req)!;

  // Request logging stays off: nothing from a resume, job or chat may reach a log.
  const app = Fastify({ logger: false, bodyLimit: MAX_FILE });
  const hash = (s: string) => createHash('sha256').update(s).digest();
  const expected = hash(o.accessCode);
  const failures = new Map<string, { count: number; since: number }>();
  const recentFailures = (key: string) => {
    const f = failures.get(key);
    return f && Date.now() - f.since < 60_000 ? f : { count: 0, since: Date.now() };
  };
  const token = (req: FastifyRequest) => String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  const NO_SIGN_IN = new Set(['/v1/status', '/v1/auth/signup', '/v1/auth/login', '/v1/auth/google', '/v1/auth/google/finish']);

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.addHook('onRequest', async req => {
    const recent = recentFailures(req.ip);
    if (recent.count >= 10) throw new AppError('too_many', 'Too many wrong codes. Wait a minute.', 429);
    if (!timingSafeEqual(hash(String(req.headers['x-access-code'] ?? '')), expected)) {
      failures.set(req.ip, { ...recent, count: recent.count + 1 });
      throw new AppError('access', 'Wrong access code.', 401);
    }
    if (NO_SIGN_IN.has(req.routeOptions.url ?? '')) return;
    const userId = userForToken(store, token(req));
    if (!userId) throw new AppError('signed_out', 'You are signed out. Go to the home screen to sign in.', 401);
    signedIn.set(req, userFor(userId));
  });

  app.setErrorHandler((e, _req, reply) => {
    if (e instanceof AppError) return reply.code(e.http).send({ code: e.code, message: e.message, retryable: e.retryable });
    if (e instanceof z.ZodError) return reply.code(400).send({ code: 'invalid', message: `Check this field: ${e.issues[0]?.path.join(' > ') || 'request'}.`, retryable: false });
    const http = (e as { statusCode?: number }).statusCode ?? 500;
    if (http === 413) return reply.code(413).send({ code: 'too_large', message: 'The file must be 10 MB or smaller.', retryable: false });
    if (http >= 500) console.error('Request failed:', (e as Error).name);
    return reply.code(http).send({ code: 'error', message: http < 500 ? 'The request was not valid.' : 'Something went wrong on the server.', retryable: http >= 500 });
  });

  const id = (req: { params: unknown }) => Id.parse(req.params).id;

  app.get('/v1/status', (): ServerStatus => ({ demo: o.demo, spentUsd: store.spentThisMonth(), limitUsd: o.limitUsd, google: !!o.google }));

  /** Counted before the slow password check, so guesses sent at the same time are limited too. */
  const limited = async <T>(req: FastifyRequest, work: () => Promise<T>): Promise<T> => {
    const key = `password ${req.ip}`;
    const recent = recentFailures(key);
    if (recent.count >= 10) throw new AppError('too_many', 'Too many tries. Wait a minute.', 429);
    failures.set(key, recent);
    recent.count++;
    const result = await work();
    recent.count--;
    return result;
  };
  const Credentials = z.object({ email: z.string().max(300), password: z.string().max(200) });
  app.post('/v1/auth/signup', (req, reply) => {
    const { email, password } = Credentials.parse(req.body);
    return limited(req, () => signUp(store, email, password)).then(session => reply.code(201).send(session));
  });
  app.post('/v1/auth/login', req => {
    const { email, password } = Credentials.parse(req.body);
    return limited(req, () => signIn(store, email, password));
  });
  const google = () => {
    if (!o.google) throw new AppError('google_off', 'Google sign-in is not set up on the PC. See README.md.', 404);
    return o.google;
  };
  app.post('/v1/auth/google', async req => google().start(req.ip, null));
  app.post('/v1/auth/google/link', async req => {
    const { password } = Credentials.pick({ password: true }).parse(req.body);
    const own = me(req).store;
    const g = google();
    await limited(req, () => confirmPassword(own, password));
    return g.start(req.ip, own.userId);
  });
  app.post('/v1/auth/google/finish', async req => {
    const { flowId, create } = z.object({ flowId: z.string().max(100), create: z.boolean().default(false) }).parse(req.body);
    return google().finish(flowId, userForToken(store, token(req)), create);
  });
  app.get('/v1/account', req => me(req).store.account());
  app.post('/v1/auth/logout', req => { signOut(store, token(req)); return { signedOut: true }; });

  app.post('/v1/resumes', async (req, reply) => {
    let input: ResumeInput;
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length < 5) throw new AppError('empty', 'That file is empty.');
      input = await readResumeFile(req.body);
    } else {
      const body = z.object({ text: z.string().max(100_000) }).parse(req.body);
      if (body.text.trim().length < 200) throw new AppError('too_short', 'Paste the full text of your resume.');
      input = { kind: 'text', text: body.text };
    }
    return reply.code(202).send(me(req).pipeline.importResume(input).profile);
  });
  // An object, because a bare null reply has no JSON body.
  app.get('/v1/profile', req => ({ profile: me(req).store.profile() }));
  app.put('/v1/profile', req => me(req).pipeline.saveProfile(ProfileEdit.parse(req.body)));
  app.post('/v1/profile/confirm', req => me(req).pipeline.confirmProfile());
  app.delete('/v1/profile', req => { me(req).store.deleteEverything(); return { deleted: true }; });

  app.get('/v1/applications', req => me(req).store.applications().map((a): ApplicationSummary => ({
    id: a.id, createdAt: a.createdAt, status: a.status, title: a.job?.title ?? 'New application', company: a.job?.company ?? null,
    scoreBefore: a.scoreBefore?.total ?? null, scoreNow: a.scoreNow?.total ?? null,
  })));
  app.post('/v1/applications', (req, reply) => {
    const body = z.object({ id: z.uuid(), jobText: z.string().max(60_000) }).parse(req.body);
    if (body.jobText.trim().length < 200) throw new AppError('too_short', 'Paste the full job description.');
    return reply.code(202).send(me(req).pipeline.createApplication(body.id, body.jobText).app);
  });
  app.get('/v1/applications/:id', (req): Application => me(req).pipeline.load(id(req)));
  app.delete('/v1/applications/:id', req => { me(req).store.deleteApplication(id(req)); return { deleted: true }; });
  app.post('/v1/applications/:id/answers', req => {
    const b = z.object({ gapId: z.string(), answer: z.string().max(3000).nullable() }).parse(req.body);
    return me(req).pipeline.answer(id(req), b.gapId, b.answer);
  });
  app.post('/v1/applications/:id/generate', (req, reply) => reply.code(202).send(me(req).pipeline.generate(id(req)).app));
  app.post('/v1/applications/:id/retry', (req, reply) => reply.code(202).send(me(req).pipeline.retry(id(req)).app));
  app.patch('/v1/applications/:id/requirements/:requirementId', req => {
    const { requirementId } = z.object({ requirementId: z.string() }).parse(req.params);
    return me(req).pipeline.changeRequirement(id(req), requirementId, z.object({ level: Level.optional(), eligible: z.boolean().nullable().optional() }).parse(req.body));
  });
  app.patch('/v1/applications/:id/bullets/:bulletId', req => {
    const { bulletId } = z.object({ bulletId: z.string() }).parse(req.params);
    const b = z.object({ decision: z.enum(['accepted', 'edited', 'rejected']), text: z.string().max(1000).optional() }).parse(req.body);
    return me(req).pipeline.decide(id(req), bulletId, b.decision, b.text);
  });
  app.post('/v1/applications/:id/score', req => me(req).pipeline.updateScore(id(req)));
  app.post('/v1/applications/:id/accept-all', req => me(req).pipeline.acceptAll(id(req)));
  app.get('/v1/applications/:id/export', async (req, reply) => {
    const { format } = z.object({ format: z.enum(['docx', 'html']) }).parse(req.query);
    const a = me(req).pipeline.forExport(id(req));
    const resume = buildResume(a);
    const file = format === 'docx' ? await toDocx(resume) : toHtml(resume);
    me(req).pipeline.markExported(a);
    return reply.type(format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/html; charset=utf-8').send(file);
  });
  return app;
}
