# Resume Tailor

A personal iPhone app that tailors a master resume to a job description. It asks about gaps, rewrites bullets in the
Google XYZ form (accomplished X, measured by Y, by doing Z), and checks every bullet against facts the user confirmed.
**Honesty is the point of the product:** nothing may reach a resume that the user's facts do not support.

- `mobile/`: Expo / React Native app. A thin client that shows server state.
- `server/`: Fastify server on the user's Windows PC. Holds all data and logic, and calls Claude.
- `docs/architecture.docx`: the full design. `README.md`: setup and troubleshooting for the user.
- `samples/jobs/`: sample job description, also used by the tests.

## Rules

- When a change affects the design (features, modules, data, API routes, security, limits, testing), update
  `docs/architecture.docx` in the same task, including its diagrams. Edit it in place; never create v2 or v3 copies.
- Update `README.md` when setup or user-visible behavior changes, and this file when something in it stops being true.
- Before writing mobile code, read `mobile/AGENTS.md`. Expo APIs change every SDK, so check the versioned docs.
- Never commit `server/.env`, `server/data/` or real resumes. Everything in `samples/` except `samples/jobs/` is ignored.
- Never log resume, job or answer text, not even inside error messages. Request logging is off on purpose.
- Test with demo mode or `DemoAi`. The real server (`npm start`) spends money.

## Commands

```bash
cd server && npm test             # node --test, no network or API key needed
cd server && npm run typecheck
cd server && npm run demo         # sample data, no AI cost; npm start is the real one
cd mobile && npm run typecheck
cd mobile && npx expo start
cd mobile && npx expo install <package>   # not npm install
```

After mobile changes, also run `npx expo-doctor` and `npx expo export --platform ios`. Mobile has no automated tests,
and ESLint is not set up (although `mobile/AGENTS.md` mentions lint).
The `.cmd` files in the root are double-click launchers for the user.

## Server (`server/src/`)

| File | Role |
|---|---|
| `index.ts` | Starts the server: env, access code, demo flag, port 8787 |
| `server.ts` | `/v1` routes, input validation (zod), access code and session checks, rate limits |
| `pipeline.ts` | The workflow: import, analyze, answer, write, review. One instance per user |
| `ai.ts` | `Ai` interface and `ClaudeAi`: prompts, model, prices, spending limit |
| `demo.ts` | `DemoAi`: canned replies. Must implement every `Ai` method |
| `facts.ts` | Fact list, and code checks on numbers, calculations, employers, titles, dates and certifications |
| `score.ts` | Cleaning of AI scores and matches, years worked, choice of gaps to ask about |
| `export.ts` | Builds the resume as DOCX, or HTML that the phone prints to PDF |
| `store.ts` | SQLite (`node:sqlite`): users, sessions, AI calls, one JSON record per profile or application |
| `auth.ts` | Sign-up, sign-in, sessions, password reset |
| `google.ts` | Google sign-in with the OAuth 2.0 device flow. Off unless both `GOOGLE_CLIENT_*` values are in `.env` |
| `types.ts` | Zod schemas for AI output, plus all shared types |

Node runs the TypeScript directly, with no build step. So use `.ts` in relative imports, `import type` for types, and no
enums, namespaces or constructor parameter properties.

### Application flow

`analyzing` → `needs_answers` (skipped if there are no open gaps) → `generating` → `in_review` → `exported`. Either working step can go to `failed`.

1. **Analyze:** read job → match facts → score → choose up to 8 questions. Each step is saved, so a retry skips finished steps.
2. **Answer:** each answer becomes facts on the application and on the master profile, for reuse.
3. **Write:** draft → code checks (`checkDraft`) → AI check. Failures get one rewrite. After a second failure the original
   bullet is kept, or a new bullet is dropped. Then the AI scores the new resume.
4. **Review:** every bullet must be decided before export. Changing a decision after export returns it to `in_review`.

Long steps answer 202 and run in the background. The phone polls every 2 seconds.

### Keep these true

- AI output is untrusted: clean its IDs and check its numbers in code. The AI writes only bullets; employers, titles,
  dates and education come straight from the profile.
- An application holds its own copy of the profile, so later profile edits do not change it.
- `updateProfile` and `updateApplication` never insert, so a record deleted during AI work stays deleted.
- The phone creates the application ID, so a repeated tap does not pay twice.
- The AI gives the score. `scoreNow` rates the resume that would be exported, not what the user said in chat. Save changes
  with `save`, which sets `scoreStale`. Only `updateScore` or the pipeline scores again, because each score costs money.
- Eligibility items are never scored, sent for matching or exported.
- Queries for user data go through a `Store` scoped with `forUser`. The spending limit covers all users together.
- The first account gets the ID `me`, which owns data saved before accounts existed.
- Every request needs `X-Access-Code`. All routes except status, sign-up and sign-in (password or Google)
  also need a session.
- Google accounts are matched by Google's ID, never by email: password sign-up does not prove who owns an address. An
  empty `password_hash` means the account only uses Google.
- AI schemas: every field is required, and nullable if it may be absent. If the model changes, update `PRICE` too.
- Throw `AppError(code, message, http, retryable)` for expected errors. The app shows `message` to the user as is.

## Mobile (`mobile/src/`)

- `app/` holds only screens (Expo Router): `index`, `connect`, `login`, `profile`, `new`, `application/[id]`.
- `application/[id].tsx` picks `Report`, `Questions` or `Review` from `components/` based on the status.
- `api.ts` makes all server calls and keeps the address, code and session in SecureStore. It imports types from
  `server/src/types.ts`, so run the mobile typecheck after changing that file.
- Build screens from `components/ui.tsx` (`Page`, `Card`, `T`, `Button`, `Field`, `Chip`) and its `color` values.
- It runs in Expo Go, so avoid libraries that need custom native code.

## Style

- Compact code with few dependencies. Comments are rare and explain why, not what.
- Text the user sees is plain, short and says what to do next.
- Test names are sentences describing behavior. API tests use `server.inject` with an in-memory `Store`.

## Status

Phase 1 is a local server on home Wi-Fi over plain HTTP. Phase 2 needs a move from JSON records in SQLite to Postgres tables.
