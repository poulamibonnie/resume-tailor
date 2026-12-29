import { fetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as SecureStore from 'expo-secure-store';
import { shareAsync } from 'expo-sharing';
import type { Account, Application, ApplicationSummary, GoogleResult, GoogleStart, Level, Profile, ProfileEdit, ServerStatus, Session } from '../../server/src/types';

export type * from '../../server/src/types';

/** `session` is missing until someone signs in. */
type Connection = { address: string; code: string; session?: Session };
let connection: Connection | null = null;

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

async function save(next: Connection) {
  connection = next;
  await SecureStore.setItemAsync('connection', JSON.stringify(next));
}

export async function loadConnection(): Promise<Connection | null> {
  const saved = await SecureStore.getItemAsync('connection');
  connection = saved ? JSON.parse(saved) : null;
  return connection;
}

/** Tests the address and code, and saves them only if they work. */
export async function connect(address: string, code: string): Promise<ServerStatus> {
  let url = address.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(url)) url = `http://${url}`;
  if (!/:\d+$/.test(url) && url.startsWith('http://')) url += ':8787';
  const previous = connection;
  // Another address may be another server, so it never gets this one's session.
  connection = { address: url, code: code.trim().toUpperCase(), session: previous?.address === url ? previous.session : undefined };
  try {
    const status = await get<ServerStatus>('/status');
    await save(connection);
    return status;
  } catch (e) {
    connection = previous;
    throw e;
  }
}

async function startSession(path: string, email: string, password: string) {
  const session = await json<Session>('POST', path, { email, password });
  await save({ ...connection!, session });
}
export const signUp = (email: string, password: string) => startSession('/auth/signup', email, password);
export const signIn = (email: string, password: string) => startSession('/auth/login', email, password);

export const startGoogle = () => json<GoogleStart>('POST', '/auth/google');
export const connectGoogle = () => json<GoogleStart>('POST', '/auth/google/link');
/** Returns true once Google has approved. Nothing is saved if the person has cancelled meanwhile. */
export async function finishGoogle(flowId: string, wanted: () => boolean): Promise<boolean> {
  const r = await json<GoogleResult>('POST', '/auth/google/finish', { flowId });
  if (r.pending) return false;
  if (r.session && wanted()) await save({ ...connection!, session: r.session });
  return true;
}

/** Signs out on this phone even if the PC cannot be reached. */
export async function signOut() {
  try {
    await request('POST', '/auth/logout');
  } catch { /* The phone forgets the session below. */ }
  if (connection) await save({ ...connection, session: undefined });
}

async function request(method: string, path: string, body?: object | File) {
  if (!connection) throw new ApiError('no_connection', 'Connect to your PC first.');
  const { session } = connection;
  const isFile = body instanceof File;
  let res;
  try {
    res = await fetch(`${connection.address}/v1${path}`, {
      method,
      headers: {
        'X-Access-Code': connection.code,
        ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(body ? { 'Content-Type': isFile ? 'application/octet-stream' : 'application/json' } : {}),
      },
      body: isFile ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('offline', 'Cannot reach your PC. Check that the server is running and that both devices are on the same Wi-Fi.');
  }
  if (!res.ok) {
    const e = await res.json().catch(() => null);
    // Forget an expired session, but not one that started while this request was running.
    if (e?.code === 'signed_out' && session && connection?.session?.token === session.token) await save({ ...connection, session: undefined });
    throw new ApiError(e?.code ?? 'error', e?.message ?? `The server replied with error ${res.status}.`);
  }
  return res;
}
const json = async <T>(method: string, path: string, body?: object | File): Promise<T> => (await request(method, path, body)).json();
const get = <T>(path: string) => json<T>('GET', path);

export const api = {
  status: () => get<ServerStatus>('/status'),
  account: () => get<Account>('/account'),
  profile: async () => (await get<{ profile: Profile | null }>('/profile')).profile,
  importFile: (uri: string) => json<Profile>('POST', '/resumes', new File(uri)),
  importText: (text: string) => json<Profile>('POST', '/resumes', { text }),
  saveProfile: (p: ProfileEdit) => json<Profile>('PUT', '/profile', p),
  confirmProfile: () => json<Profile>('POST', '/profile/confirm'),
  deleteEverything: () => json('DELETE', '/profile'),
  applications: () => get<ApplicationSummary[]>('/applications'),
  application: (id: string) => get<Application>(`/applications/${id}`),
  createApplication: (id: string, jobText: string) => json<Application>('POST', '/applications', { id, jobText }),
  deleteApplication: (id: string) => json('DELETE', `/applications/${id}`),
  answer: (id: string, gapId: string, answer: string | null) => json<Application>('POST', `/applications/${id}/answers`, { gapId, answer }),
  generate: (id: string) => json<Application>('POST', `/applications/${id}/generate`),
  retry: (id: string) => json<Application>('POST', `/applications/${id}/retry`),
  changeRequirement: (id: string, rid: string, change: { level?: Level; eligible?: boolean | null }) =>
    json<Application>('PATCH', `/applications/${id}/requirements/${rid}`, change),
  decide: (id: string, bulletId: string, decision: 'accepted' | 'edited' | 'rejected', text?: string) =>
    json<Application>('PATCH', `/applications/${id}/bullets/${bulletId}`, { decision, text }),
  updateScore: (id: string) => json<Application>('POST', `/applications/${id}/score`),
  acceptAll: (id: string) => json<Application>('POST', `/applications/${id}/accept-all`),
};

export async function shareResume(app: Application, format: 'docx' | 'pdf') {
  const res = await request('GET', `/applications/${app.id}/export?format=${format === 'docx' ? 'docx' : 'html'}`);
  const name = `${app.profile.contact.name} ${app.job?.company ?? app.job?.title ?? ''} Resume`.replace(/[^\p{L}\p{N} -]/gu, '').replace(/\s+/g, ' ').trim();
  const file = new File(Paths.cache, `${name}.${format}`);
  if (file.exists) file.delete();
  try {
    if (format === 'docx') {
      await file.write(await res.bytes());
    } else {
      const printed = await Print.printToFileAsync({ html: await res.text(), width: 612, height: 792, margins: { top: 47, bottom: 47, left: 47, right: 47 } });
      await new File(printed.uri).move(file);
    }
    await shareAsync(file.uri, format === 'docx'
      ? { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', UTI: 'org.openxmlformats.wordprocessingml.document' }
      : { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
  } finally {
    // Do not leave copies of the resume in the app's cache.
    const left = new File(Paths.cache, `${name}.${format}`);
    if (left.exists) left.delete();
  }
}
