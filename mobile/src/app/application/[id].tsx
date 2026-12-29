import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { api, messageOf } from '../../api';
import type { Application } from '../../api';
import { Questions } from '../../components/Questions';
import { Report } from '../../components/Report';
import { Review } from '../../components/Review';
import { Button, Card, ErrorNote, Page, T, Working } from '../../components/ui';

export default function ApplicationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [app, setApp] = useState<Application | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Runs one request and shows its result. Returns true when it worked. */
  const run = useCallback(async (send: () => Promise<Application>) => {
    setBusy(true);
    setError(null);
    try {
      setApp(await send());
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { void run(() => api.application(id)); }, [id, run]);

  const working = app?.status === 'analyzing' || app?.status === 'generating';
  useEffect(() => {
    if (!working) return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const next = await api.application(id);
        if (live) { setApp(next); setError(null); }
      } catch (e) {
        if (live) setError(messageOf(e));
      }
    }, 2000);
    return () => { live = false; clearInterval(timer); };
  }, [working, id]);

  const remove = () => Alert.alert('Delete this application?', 'Its report and tailored bullets are removed from your PC.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await api.deleteApplication(id); router.dismissTo('/'); } catch (e) { setError(messageOf(e)); } } },
  ]);

  const title = <Stack.Screen options={{ title: app?.job?.title ?? 'Application' }} />;
  if (!app) return <Page>{title}<ErrorNote text={error} />{error ? <Button title="Try again" onPress={() => run(() => api.application(id))} /> : <Working text="Loading" />}</Page>;

  if (working) {
    const step = app.status === 'generating' ? (app.bullets ? 'Scoring your new resume' : 'Writing your bullets and checking every fact') : !app.job ? 'Reading the job description' : !app.match ? 'Comparing it with your experience' : !app.scoreBefore ? 'Scoring your resume' : 'Preparing your questions';
    return <Page>{title}<Working text={`${step}. You can close the app; your PC keeps working.`} /><ErrorNote text={error} /></Page>;
  }
  if (app.status === 'failed') {
    return (
      <Page>{title}
        <Card tone="bad"><T kind="heading">This step did not finish</T><T>{app.error}</T><T kind="quiet">Finished steps are saved and will not run again.</T></Card>
        <ErrorNote text={error} />
        <Button title="Retry" busy={busy} onPress={() => run(() => api.retry(id))} />
        <Button kind="danger" title="Delete application" onPress={remove} />
      </Page>
    );
  }
  const shared = { app, busy, error, run };
  if (app.status === 'needs_answers') {
    return <>{title}{asking && app.gaps?.some(g => g.status === 'open')
      ? <Questions {...shared} onClose={() => setAsking(false)} />
      : <Report {...shared} onAsk={() => setAsking(true)} onDelete={remove} />}</>;
  }
  return <>{title}<Review {...shared} onDelete={remove} /></>;
}
