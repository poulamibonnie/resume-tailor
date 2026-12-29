import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable } from 'react-native';
import { api, ApiError, loadConnection, messageOf, signOut } from '../api';
import type { Account, ApplicationSummary, Profile, ServerStatus, Status } from '../api';
import { Google } from '../components/Google';
import { Button, Card, Chip, ErrorNote, Page, Row, T, Working } from '../components/ui';

const LABEL: Record<Status, string> = {
  analyzing: 'Analyzing', needs_answers: 'Questions waiting', generating: 'Writing', in_review: 'Ready to review', exported: 'Exported', failed: 'Needs a retry',
};

export default function Home() {
  const [data, setData] = useState<{ account: Account; status: ServerStatus; profile: Profile | null; list: ApplicationSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef(0); // A slow reply must not show one person's data to the next.

  const load = useCallback(async () => {
    const turn = ++latest.current;
    setError(null);
    try {
      const c = await loadConnection();
      if (!c) return router.push('/connect');
      if (!c.session) { setData(null); return router.push('/login'); }
      const [status, account, profile, list] = await Promise.all([api.status(), api.account(), api.profile(), api.applications()]);
      if (turn === latest.current) setData({ account, status, profile, list });
    } catch (e) {
      if (turn !== latest.current) return;
      if (e instanceof ApiError && e.code === 'signed_out') { setData(null); return router.push('/login'); }
      setError(messageOf(e));
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const leave = () => Alert.alert('Sign out?', 'Your data stays on your PC. Sign in again to see it.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', onPress: async () => { latest.current++; setData(null); await signOut(); await load(); } },
  ]);

  const ready = data?.profile?.status === 'confirmed';
  return (
    <Page footer={ready ? <Button title="Tailor for a new job" onPress={() => router.push('/new')} /> : null}>
      <ErrorNote text={error} />
      {error ? <Button kind="plain" title="Try again" onPress={load} /> : null}
      {!data && !error ? <Working text="Connecting to your PC" /> : null}
      {data?.status.demo ? <Card tone="warn"><T>Demo mode: everything uses a sample resume and job. Your own files are not read.</T></Card> : null}
      {data && !ready ? (
        <Card>
          <T kind="heading">{data.profile ? 'Finish your profile' : 'Start with your resume'}</T>
          <T>{data.profile ? 'Check what was read from your resume, then confirm it.' : 'Import your master resume once. Every application is built from it.'}</T>
          <Button title={data.profile ? 'Review profile' : 'Import resume'} onPress={() => router.push('/profile')} />
        </Card>
      ) : null}
      {ready && !data.list.length ? <Card><T kind="heading">No applications yet</T><T>Paste a job description to see how well your resume matches it.</T></Card> : null}
      {data?.list.map(a => (
        <Pressable key={a.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/application/[id]', params: { id: a.id } })}>
          <Card>
            <T kind="heading">{a.title}</T>
            {a.company ? <T kind="quiet">{a.company}</T> : null}
            <Row>
              <Chip text={LABEL[a.status]} tone={a.status === 'failed' ? 'bad' : a.status === 'exported' ? 'good' : a.status === 'needs_answers' || a.status === 'in_review' ? 'warn' : 'quiet'} />
              {a.scoreNow !== null ? <T kind="quiet">Match {a.scoreBefore === a.scoreNow ? a.scoreNow : `${a.scoreBefore} → ${a.scoreNow}`}</T> : null}
            </Row>
          </Card>
        </Pressable>
      ))}
      {ready ? <Button kind="plain" title="Edit profile" onPress={() => router.push('/profile')} /> : null}
      <Button kind="plain" title="Connection" onPress={() => router.push('/connect')} />
      {data?.status.google && !data.account.google ? <Google link onDone={load} /> : null}
      {data ? <Button kind="plain" title="Sign out" onPress={leave} /> : null}
      {data ? <T kind="quiet" style={{ textAlign: 'center' }}>Signed in as {data.account.email}{data.account.google ? ', with Google connected' : ''}</T> : null}
      {data && !data.status.demo ? <T kind="quiet" style={{ textAlign: 'center' }}>AI spending this month: ${data.status.spentUsd.toFixed(2)} of ${data.status.limitUsd}</T> : null}
    </Page>
  );
}
