import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { ApiError, connectGoogle, finishGoogle, messageOf, startGoogle } from '../api';
import type { GoogleStart } from '../api';
import { Button, Card, ErrorNote, T, Working } from './ui';

/** Signs in with Google, or connects Google to the account that is signed in. */
export function Google({ link, onDone }: { link?: boolean; onDone: () => void }) {
  const [flow, setFlow] = useState<GoogleStart | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!flow) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const done = await finishGoogle(flow.flowId, () => live);
        if (!live) return;
        if (done) { setFlow(null); return onDone(); }
      } catch (e) {
        if (!live) return;
        // A lost connection may come back, so keep waiting.
        if (!(e instanceof ApiError && (e.code === 'offline' || e.code === 'google_offline'))) { setFlow(null); return setError(messageOf(e)); }
      }
      timer = setTimeout(check, flow.interval * 1000);
    };
    timer = setTimeout(check, flow.interval * 1000);
    return () => { live = false; clearTimeout(timer); };
    // onDone is left out: it may be a new function on each render, which would restart the wait.
  }, [flow]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setFlow(await (link ? connectGoogle : startGoogle)());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const open = async (url: string) => {
    try {
      // The PC sends this address over plain HTTP, so open it only if it is really Google.
      if (!/^https:\/\/([a-z0-9-]+\.)*google\.com(\/|$)/.test(url)) throw new Error('That is not a Google address. Start again.');
      await Linking.openURL(url);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  if (!flow) return <><Button kind="plain" title={link ? 'Connect Google' : 'Continue with Google'} busy={busy} onPress={start} /><ErrorNote text={error} /></>;
  return (
    <Card tone="accent">
      <T kind="heading">Enter this code at Google</T>
      <T selectable style={{ fontSize: 28, lineHeight: 36, fontWeight: '700' }}>{flow.userCode}</T>
      <T>Remember or copy the code, open Google, then come back here. Only use a code you asked for yourself.</T>
      <Button title="Open Google" onPress={() => open(flow.url)} />
      <Working text="Waiting for Google" />
      <ErrorNote text={error} />
      <Button kind="plain" title="Cancel" onPress={() => { setFlow(null); setError(null); }} />
    </Card>
  );
}
