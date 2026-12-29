import { z } from 'zod';

// ---------- What the AI returns ----------
// Every field is required. Anything that may be absent is nullable, so the
// model can say "not stated" instead of making up a value.

export const ParsedResume = z.object({
  contact: z.object({
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    location: z.string().nullable(),
    links: z.array(z.string()),
  }),
  summary: z.string().nullable(),
  experiences: z.array(z.object({
    employer: z.string(),
    title: z.string(),
    start: z.string().nullable(),
    end: z.string().nullable(),
    location: z.string().nullable(),
    bullets: z.array(z.string()),
  })),
  education: z.array(z.string()),
  certifications: z.array(z.string()),
  skills: z.array(z.string()),
  layout: z.object({
    singleColumn: z.boolean(),
    standardHeadings: z.boolean(),
    noTables: z.boolean(),
    readableDates: z.boolean(),
  }),
});
export type ParsedResume = z.infer<typeof ParsedResume>;

export const Level = z.enum(['required', 'core', 'preferred', 'eligibility']);
export type Level = z.infer<typeof Level>;

export const ParsedJob = z.object({
  title: z.string(),
  company: z.string().nullable(),
  minYears: z.number().nullable(),
  requirements: z.array(z.object({
    text: z.string(),
    group: z.string().nullable(),
    kind: z.enum(['skill', 'qualification']),
    level: Level,
  })),
});
export type ParsedJob = z.infer<typeof ParsedJob>;

export const Strength = z.enum(['shown', 'listed', 'missing']);
export type Strength = z.infer<typeof Strength>;

export const GapType = z.enum(['skill', 'result', 'measure', 'method', 'true_gap']);
export type GapType = z.infer<typeof GapType>;

export const MatchResult = z.object({
  titleMatch: z.enum(['same', 'related', 'different']),
  matches: z.array(z.object({
    requirementId: z.string(),
    factIds: z.array(z.string()),
    strength: Strength,
  })),
  bullets: z.array(z.object({
    bulletId: z.string(),
    achievement: z.boolean(),
    hasX: z.boolean(),
    hasY: z.boolean(),
    hasZ: z.boolean(),
  })),
  gaps: z.array(z.object({
    requirementId: z.string().nullable(),
    bulletId: z.string().nullable(),
    note: z.string(),
    type: GapType,
  })),
});
export type MatchResult = z.infer<typeof MatchResult>;

export const Questions = z.object({
  questions: z.array(z.object({
    question: z.string(),
    quickReplies: z.array(z.string()),
    gapId: z.string(),
  })),
});
export type Questions = z.infer<typeof Questions>;

export const AnswerResult = z.object({
  confirmsRequirement: z.boolean(),
  skills: z.array(z.string()),
  facts: z.array(z.object({
    text: z.string(),
    experienceId: z.string().nullable(),
  })),
});
export type AnswerResult = z.infer<typeof AnswerResult>;

export const Calculation = z.object({
  inputs: z.array(z.number()),
  result: z.number(),
  kind: z.enum(['percent_change', 'difference', 'sum', 'product', 'ratio']),
});
export type Calculation = z.infer<typeof Calculation>;

export const Draft = z.object({
  experienceId: z.string(),
  originalId: z.string().nullable(),
  x: z.string().nullable(),
  y: z.string().nullable(),
  z: z.string().nullable(),
  text: z.string(),
  factIds: z.array(z.string()),
  requirementIds: z.array(z.string()),
  calculations: z.array(Calculation),
});
export type Draft = z.infer<typeof Draft>;

export const Drafts = z.object({ bullets: z.array(Draft) });
export type Drafts = z.infer<typeof Drafts>;

export const CheckResult = z.object({
  results: z.array(z.object({
    index: z.number(),
    unsupported: z.array(z.string()),
    supported: z.boolean(),
  })),
});
export type CheckResult = z.infer<typeof CheckResult>;

const Rated = z.object({ reason: z.string(), score: z.number() });
export const ScoreResult = z.object({
  required: Rated.nullable(),
  preferred: Rated.nullable(),
  experience: Rated,
  bullets: Rated,
  format: Rated,
  total: z.number(),
});
export type ScoreResult = z.infer<typeof ScoreResult>;

// ---------- What the server stores and the app shows ----------

export type Contact = ParsedResume['contact'];

export type Experience = {
  id: string;
  employer: string;
  title: string;
  start: string | null;
  end: string | null;
  location: string | null;
  bullets: { id: string; text: string }[];
};

export type Fact = {
  id: string;
  kind: 'bullet' | 'answer' | 'skill' | 'education' | 'certification';
  text: string;
  experienceId: string | null;
};

export type Profile = {
  id: string;
  status: 'parsing' | 'needs_review' | 'confirmed' | 'failed';
  error: string | null;
  contact: Contact;
  summary: string | null;
  experiences: Experience[];
  education: string[];
  certifications: string[];
  skills: string[];
  layout: ParsedResume['layout'];
  /** Facts the user gave in chat. Reused for later applications. */
  answers: Fact[];
};

/** What the profile screen sends back. */
export type ProfileEdit = Pick<Profile, 'contact' | 'summary' | 'experiences' | 'education' | 'certifications' | 'skills'> & { removedAnswerIds: string[] };

export type Requirement = ParsedJob['requirements'][number] & {
  id: string;
  /** The user's own answer for eligibility items. Never scored or exported. */
  eligible: boolean | null;
};

export type Gap = {
  id: string;
  type: GapType;
  requirementId: string | null;
  bulletId: string | null;
  note: string;
  points: number;
  question: string | null;
  quickReplies: string[];
  answer: string | null;
  status: 'open' | 'answered' | 'skipped' | 'reported';
};

export type Bullet = Draft & {
  id: string;
  original: string | null;
  check: 'passed' | 'kept_original';
  problems: string[];
  decision: 'pending' | 'accepted' | 'edited' | 'rejected';
  userText: string | null;
  warning: string | null;
};

export type Score = {
  total: number;
  /** `value` is 0 to 1. `reason` is missing on scores saved before the AI gave them. */
  components: { name: string; value: number; reason?: string }[];
};

export type Resume = {
  name: string; contact: string; summary: string | null; skills: string[];
  jobs: { title: string; employer: string; place: string; dates: string; bullets: string[] }[];
  education: string[]; certifications: string[];
};

export type Status = 'analyzing' | 'needs_answers' | 'generating' | 'in_review' | 'exported' | 'failed';

export type Application = {
  id: string;
  createdAt: string;
  status: Status;
  failedDuring: 'analyzing' | 'generating' | null;
  error: string | null;
  jobText: string;
  /** Copy of the profile, so later profile edits do not change this application. */
  profile: Profile;
  job: { title: string; company: string | null; minYears: number | null } | null;
  requirements: Requirement[];
  match: MatchResult | null;
  gaps: Gap[] | null;
  bullets: Bullet[] | null;
  /** The resume before any answers or rewriting, which scoreBefore rates. */
  original?: Resume;
  scoreBefore: Score | null;
  scoreNow: Score | null;
  /** What the scores were given for, and whether the resume or levels changed since. */
  scoredFor?: { levels: string; resume: string };
  scoreStale?: boolean;
};

export type ApplicationSummary = {
  id: string;
  createdAt: string;
  status: Status;
  title: string;
  company: string | null;
  scoreBefore: number | null;
  scoreNow: number | null;
};

/** What the phone keeps after signing in. */
export type Session = { token: string; email: string };
export type Account = { email: string; google: boolean };
export type GoogleStart = { flowId: string; userCode: string; url: string; interval: number };
/** `newEmail` asks the person to agree to a new account. `session` is null when Google was connected to a signed-in account. */
export type GoogleResult = { pending: true } | { pending: false; newEmail: string } | { pending: false; session: Session | null };
export type ServerStatus = { demo: boolean; spentUsd: number; limitUsd: number; google: boolean };
