import * as Linking from 'expo-linking';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ApiError, connectGoogle, finishGoogle, messageOf, startGoogle } from '../api';
import type { GoogleStart } from '../api';
import { Button, Card, ErrorNote, Field, T, Working } from './ui';

/** Signs in with Google, or connects Google to the account that is signed in. */
export function Google({ link, onDone }: { link?: boolean; onDone: () => void }) {
  const [flow, setFlow] = useState<GoogleStart | null>(null);
  const [newEmail, setNewEmail] = useState<string | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<string | null>(null); // The flow on screen. A late reply for another one is ignored.

  const show = (next: GoogleStart | null) => { current.current = next?.flowId ?? null; setFlow(next); setNewEmail(null); setPassword(null); };
  const stop = (problem: string | null) => { show(null); setError(problem); };

  // Waits only while this screen is in front, so it never asks a server chosen on the Connection screen.
  useFocusEffect(useCallback(() => {
    if (!flow || newEmail) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const r = await finishGoogle(flow.flowId, () => live);
        if (!live) return;
        if ('newEmail' in r) return setNewEmail(r.newEmail);
        if (!r.pending) { stop(null); return onDone(); }
      } catch (e) {
        if (!live) return;
        // A lost connection may come back, so keep waiting.
        if (!(e instanceof ApiError && (e.code === 'offline' || e.code === 'google_offline'))) return stop(messageOf(e));
      }
      timer = setTimeout(check, flow.interval * 1000);
    };
    timer = setTimeout(check, flow.interval * 1000);
    return () => { live = false; clearTimeout(timer); };
    // onDone is left out: it may be a new function on each render, which would restart the wait.
  }, [flow, newEmail]));

  const work = async (send: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await send();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const start = () => work(async () => show(await (link ? connectGoogle(password ?? '') : startGoogle())));
  const create = (flowId: string) => work(async () => {
    await finishGoogle(flowId, () => current.current === flowId, true);
    if (current.current === flowId) { stop(null); onDone(); }
  });
  const open = (url: string) => work(async () => {
    // The PC sends this address over plain HTTP, so open it only if it is really Google.
    if (!/^https:\/\/([a-z0-9-]+\.)*google\.com(\/|$)/.test(url)) throw new Error('That is not a Google address. Start again.');
    await Linking.openURL(url);
  });

  if (flow && newEmail) return (
    <Card tone="accent">
      <T kind="heading">Create a new account?</T>
      <T>No account here uses {newEmail}. If you already have one under another email, cancel, sign in with its password, then tap Connect Google.</T>
      <ErrorNote text={error} />
      <Button title="Create account" busy={busy} onPress={() => create(flow.flowId)} />
      <Button kind="plain" title="Cancel" disabled={busy} onPress={() => stop(null)} />
    </Card>
  );
  if (flow) return (
    <Card tone="accent">
      <T kind="heading">Enter this code at Google</T>
      <T selectable style={{ fontSize: 28, lineHeight: 36, fontWeight: '700' }}>{flow.userCode}</T>
      <T>Remember or copy the code, open Google, then come back here. Only use a code you asked for yourself.</T>
      <Button title="Open Google" onPress={() => open(flow.url)} />
      <Working text="Waiting for Google" />
      <ErrorNote text={error} />
      <Button kind="plain" title="Cancel" onPress={() => stop(null)} />
    </Card>
  );
  if (link && password !== null) return (
    <Card>
      <Field label="Your password for this app" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="current-password" />
      <ErrorNote text={error} />
      <Button title="Continue" busy={busy} disabled={!password} onPress={start} />
      <Button kind="plain" title="Cancel" disabled={busy} onPress={() => stop(null)} />
    </Card>
  );
  return <><Button kind="plain" title={link ? 'Connect Google' : 'Continue with Google'} busy={busy} onPress={link ? () => setPassword('') : start} /><ErrorNote text={error} /></>;
}
