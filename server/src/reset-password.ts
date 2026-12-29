import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { resetPassword } from './auth.ts';
import { Store } from './store.ts';

const demo = process.argv.includes('--demo');
const path = fileURLToPath(new URL(`../data/${demo ? 'demo' : 'resume-tailor'}.db`, import.meta.url));
if (!existsSync(path)) {
  console.error('There are no accounts yet.');
  process.exit(1);
}
const store = new Store(path);
const input = createInterface({ input: process.stdin, output: process.stdout });
const lines = input[Symbol.asyncIterator]();
const ask = async (question: string) => {
  input.setPrompt(question);
  input.prompt();
  const line = await lines.next();
  if (line.done) throw new Error('Cancelled. The password was not changed.');
  return line.value;
};
try {
  console.log(`Reset a password for the ${demo ? 'DEMO' : 'real'} server. The new password is visible as you type.\n`);
  const email = await ask('Account email: ');
  const password = await ask('New password (at least 10 characters): ');
  await resetPassword(store, email, password);
  console.log('\nPassword changed. Sign in again on the iPhone. If you used Google, connect it again there.');
} catch (e) {
  console.error(`\n${e instanceof Error ? e.message : 'Something went wrong.'}`);
  process.exitCode = 1;
} finally {
  input.close();
  store.close();
}
