import { randomInt } from 'node:crypto';
import { appendFileSync, existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ClaudeAi } from './ai.ts';
import { DemoAi } from './demo.ts';
import { GoogleSignIn } from './google.ts';
import { buildServer } from './server.ts';
import { Store } from './store.ts';

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const envFile = path('.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

let accessCode = process.env.ACCESS_CODE?.trim();
if (!accessCode) {
  // No look-alike characters such as 0/O or 1/I.
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  accessCode = Array.from({ length: 10 }, () => letters[randomInt(letters.length)]).join('');
  appendFileSync(envFile, `\nACCESS_CODE=${accessCode}\n`);
}

const demo = process.argv.includes('--demo');
const limitUsd = Number(process.env.MONTHLY_LIMIT_USD || 20);
const port = Number(process.env.PORT || 8787);
if (!Number.isFinite(limitUsd) || limitUsd < 0) throw new Error('MONTHLY_LIMIT_USD in server/.env must be a number.');

const googleId = process.env.GOOGLE_CLIENT_ID?.trim(), googleSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
if (!googleId !== !googleSecret) throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server/.env, or neither.');

const store = new Store(path(demo ? 'data/demo.db' : 'data/resume-tailor.db'));
const ai = (s: Store) => (demo ? new DemoAi() : new ClaudeAi(s, limitUsd));
const google = googleId && googleSecret ? new GoogleSignIn(store, { id: googleId, secret: googleSecret }) : null;
await buildServer({ store, ai, accessCode, demo, limitUsd, google }).listen({ port, host: '0.0.0.0' });

const addresses = Object.values(networkInterfaces()).flat().filter(a => a?.family === 'IPv4' && !a.internal).map(a => `http://${a!.address}:${port}`);
console.log(`
Resume Tailor server is running${demo ? ' in DEMO MODE (sample data, no AI cost)' : ''}.

  Address      ${addresses.join('\n               ') || `http://localhost:${port}`}
  Access code  ${accessCode}

Enter both in the iPhone app, then create an account or sign in. Keep this window open. Press Ctrl+C to stop.
Use trusted home Wi-Fi only: the connection is not encrypted.
`);
