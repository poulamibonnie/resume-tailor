import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AppError } from './errors.ts';
import type { Store } from './store.ts';
import type { Session } from './types.ts';

const SESSION_DAYS = 90;
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

const derive = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) =>
  scrypt(password.normalize('NFKC'), salt, 32, COST, (e, key) => (e ? reject(e) : resolve(key))));
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

function readEmail(email: string) {
  const r = z.email().max(254).safeParse(email.trim().toLowerCase());
  if (!r.success) throw new AppError('email', 'Enter a valid email address.');
  return r.data;
}
function checkNewPassword(password: string) {
  if (password.length < 10) throw new AppError('password', 'Use a password with at least 10 characters.');
}

/** Only a hash of the token is stored, so a copy of the database cannot be used to sign in. */
export function startSession(store: Store, user: { id: string; email: string }): Session {
  const token = randomBytes(32).toString('base64url');
  store.addSession(hashToken(token), user.id, new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString());
  return { token, email: user.email };
}

export async function signUp(store: Store, email: string, password: string): Promise<Session> {
  const address = readEmail(email);
  checkNewPassword(password);
  const user = store.addUser(address, await hashPassword(password));
  if (!user) throw new AppError('email_taken', 'That email already has an account. Sign in instead.', 409);
  return startSession(store, user);
}

async function checkPassword(store: Store, email: string, password: string) {
  const user = store.userByEmail(email.trim().toLowerCase());
  // An unknown email, or an account that only uses Google, takes as long as a wrong password, so timing does not reveal who has an account.
  const [salt, key] = (user?.passwordHash || `${'A'.repeat(22)}==:${'A'.repeat(43)}=`).split(':').map(s => Buffer.from(s, 'base64')) as [Buffer, Buffer];
  const matches = timingSafeEqual(await derive(password, salt), key);
  return user?.passwordHash && matches ? user : null;
}

export async function signIn(store: Store, email: string, password: string): Promise<Session> {
  const user = await checkPassword(store, email, password);
  if (!user) throw new AppError('sign_in', 'Wrong email or password.', 401);
  return startSession(store, user);
}

/** Asked again before a lasting change, so a borrowed phone or copied session is not enough. */
export async function confirmPassword(store: Store, password: string) {
  if (!await checkPassword(store, store.account()?.email ?? '', password)) throw new AppError('password', 'Wrong password.', 403);
}

/** Also signs the account out on every phone and disconnects Google. */
export async function resetPassword(store: Store, email: string, password: string) {
  checkNewPassword(password);
  if (!store.setPassword(email.trim().toLowerCase(), await hashPassword(password))) throw new AppError('not_found', 'No account has that email.', 404);
}

export const userForToken = (store: Store, token: string) => (token ? store.sessionUser(hashToken(token)) : null);
export const signOut = (store: Store, token: string) => store.deleteSession(hashToken(token));
