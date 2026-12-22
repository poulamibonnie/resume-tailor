import { getDocumentAsync } from 'expo-document-picker';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { api, messageOf } from '../api';
import type { Profile } from '../api';
import { Button, Card, ErrorNote, Field, Page, Row, T, Working } from '../components/ui';

const TYPES = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

export default function ProfileScreen() {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setProfile(await api.profile());
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const parsing = profile?.status === 'parsing';
  useEffect(() => {
    if (!parsing) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [parsing, load]);

  if (profile === undefined) return <Page><ErrorNote text={error} />{error ? <Button title="Try again" onPress={load} /> : <Working text="Loading" />}</Page>;
  if (parsing) return <Page><Working text="Reading your resume. This can take a minute." /><ErrorNote text={error} /></Page>;
  if (!profile || profile.status === 'failed' || importing) {
    return <Import problem={profile?.status === 'failed' ? profile.error : null} onStarted={p => { setImporting(false); setProfile(p); }} onCancel={importing ? () => setImporting(false) : undefined} />;
  }
  return <Editor key={profile.id} profile={profile} onReplace={() => Alert.alert('Import a new resume?', 'It replaces this profile and the answers saved with it. Past applications stay.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Continue', onPress: () => setImporting(true) },
  ])} />;
}

function Import({ problem, onStarted, onCancel }: { problem: string | null; onStarted: (p: Profile) => void; onCancel?: () => void }) {
  const [text, setText] = useState('');
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(problem);

  const start = async (send: () => Promise<Profile | null>) => {
    setBusy(true);
    setError(null);
    try {
      const p = await send();
      if (p) onStarted(p);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = () => start(async () => {
    const r = await getDocumentAsync({ type: TYPES, copyToCacheDirectory: true });
    return r.canceled ? null : api.importFile(r.assets[0]!.uri);
  });

  return (
    <Page>
      <ErrorNote text={error} />
      <Card tone="accent">
        <T kind="heading">Before you import</T>
        <T>Your resume, job descriptions and answers are saved on your PC and sent to Anthropic's Claude AI to do the work. Anthropic keeps them for 30 days, even if you delete them here.</T>
        <T>By importing, you agree to send them.</T>
      </Card>
      {pasting ? (
        <>
          <Field label="Resume text" value={text} onChangeText={setText} multiline scrollEnabled={false} style={{ minHeight: 240 }} />
          <Button title="Import this text" busy={busy} disabled={text.trim().length < 200} onPress={() => start(() => api.importText(text))} />
        </>
      ) : (
        <>
          <Button title="Choose a PDF or Word file" busy={busy} onPress={pick} />
          <Button kind="plain" title="Paste text instead" disabled={busy} onPress={() => setPasting(true)} />
        </>
      )}
      {onCancel ? <Button kind="plain" title="Cancel" onPress={onCancel} /> : null}
    </Page>
  );
}

const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean);
let counter = 0;
const tempId = () => `new-${Date.now()}-${counter++}`;

function Editor({ profile, onReplace }: { profile: Profile; onReplace: () => void }) {
  const [p, setP] = useState(profile);
  const [lists, setLists] = useState({ skills: p.skills.join('\n'), education: p.education.join('\n'), certifications: p.certifications.join('\n'), links: p.contact.links.join('\n') });
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const contact = (key: 'name' | 'email' | 'phone' | 'location') => (v: string) => setP({ ...p, contact: { ...p.contact, [key]: key === 'name' ? v : v || null } });
  const job = (id: string, change: Partial<Profile['experiences'][number]>) => setP({ ...p, experiences: p.experiences.map(e => (e.id === id ? { ...e, ...change } : e)) });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveProfile({
        contact: { ...p.contact, links: lines(lists.links) }, summary: p.summary || null, experiences: p.experiences,
        skills: lines(lists.skills), education: lines(lists.education), certifications: lines(lists.certifications), removedAnswerIds: removed,
      });
      await api.confirmProfile();
      router.dismissTo('/');
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const removeAll = () => Alert.alert('Delete all your data?', 'This removes your profile, answers and every application from your PC. Your account stays. It cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { try { await api.deleteEverything(); router.dismissTo('/'); } catch (e) { setError(messageOf(e)); } } },
  ]);

  return (
    <Page footer={<><ErrorNote text={error} /><Button title={profile.status === 'confirmed' ? 'Save changes' : 'These facts are correct'} onPress={save} busy={busy} /></>}>
      <T>Only what is on this page can appear in your resumes. Fix anything that was read wrong.</T>
      <Card>
        <T kind="heading">Contact</T>
        <Field label="Name" value={p.contact.name} onChangeText={contact('name')} />
        <Field label="Email" value={p.contact.email ?? ''} onChangeText={contact('email')} keyboardType="email-address" autoCapitalize="none" />
        <Field label="Phone" value={p.contact.phone ?? ''} onChangeText={contact('phone')} keyboardType="phone-pad" />
        <Field label="Location" value={p.contact.location ?? ''} onChangeText={contact('location')} />
        <Field label="Links, one per line" value={lists.links} onChangeText={links => setLists({ ...lists, links })} multiline scrollEnabled={false} autoCapitalize="none" />
      </Card>
      <Card><Field label="Summary" value={p.summary ?? ''} onChangeText={summary => setP({ ...p, summary })} multiline scrollEnabled={false} /></Card>
      {p.experiences.map(e => (
        <Card key={e.id}>
          <T kind="heading">{e.title || 'New job'}</T>
          <Field label="Job title" value={e.title} onChangeText={title => job(e.id, { title })} />
          <Field label="Employer" value={e.employer} onChangeText={employer => job(e.id, { employer })} />
          <Field label="Start" value={e.start ?? ''} onChangeText={v => job(e.id, { start: v || null })} placeholder="Jan 2022" />
          <Field label="End" value={e.end ?? ''} onChangeText={v => job(e.id, { end: v || null })} placeholder="Present" />
          <Field label="Location" value={e.location ?? ''} onChangeText={v => job(e.id, { location: v || null })} />
          {e.bullets.map((b, i) => (
            <Field key={b.id} label={`Bullet ${i + 1}`} value={b.text} multiline scrollEnabled={false} placeholder="Leave empty to remove"
              onChangeText={text => job(e.id, { bullets: e.bullets.map(x => (x.id === b.id ? { ...x, text } : x)) })} />
          ))}
          <Row>
            <Button kind="plain" title="Add bullet" onPress={() => job(e.id, { bullets: [...e.bullets, { id: tempId(), text: '' }] })} />
            <Button kind="danger" title="Remove job" onPress={() => setP({ ...p, experiences: p.experiences.filter(x => x.id !== e.id) })} />
          </Row>
        </Card>
      ))}
      <Button kind="plain" title="Add a job" onPress={() => setP({ ...p, experiences: [...p.experiences, { id: tempId(), employer: '', title: '', start: null, end: null, location: null, bullets: [{ id: tempId(), text: '' }] }] })} />
      <Card>
        <Field label="Skills, one per line" value={lists.skills} onChangeText={skills => setLists({ ...lists, skills })} multiline scrollEnabled={false} />
        <Field label="Education, one per line" value={lists.education} onChangeText={education => setLists({ ...lists, education })} multiline scrollEnabled={false} />
        <Field label="Certifications, one per line" value={lists.certifications} onChangeText={certifications => setLists({ ...lists, certifications })} multiline scrollEnabled={false} />
      </Card>
      {p.answers.some(a => !removed.includes(a.id)) ? (
        <Card>
          <T kind="heading">Facts from your answers</T>
          {p.answers.filter(a => !removed.includes(a.id)).map(a => (
            <Row key={a.id}><T style={{ flex: 1 }}>{a.text}</T><Button kind="danger" title="Remove" onPress={() => setRemoved([...removed, a.id])} /></Row>
          ))}
        </Card>
      ) : null}
      <Button kind="plain" title="Import a different resume" onPress={onReplace} />
      <Button kind="danger" title="Delete all my data" onPress={removeAll} />
    </Page>
  );
}
