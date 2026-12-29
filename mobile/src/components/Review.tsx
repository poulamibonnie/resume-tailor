import { useState } from 'react';
import { api, messageOf, shareResume } from '../api';
import type { Bullet } from '../api';
import type { Shared } from './Report';
import { ScoreCard } from './ScoreCard';
import { Button, Card, Chip, color, ErrorNote, Field, Page, Row, T } from './ui';

export function Review({ app, busy, error, run, onDelete }: Shared & { onDelete: () => void }) {
  const [sharing, setSharing] = useState<'docx' | 'pdf' | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const bullets = app.bullets ?? [];
  const pending = bullets.filter(b => b.decision === 'pending').length;
  const kept = bullets.filter(b => b.check === 'kept_original');

  const share = async (format: 'docx' | 'pdf') => {
    setSharing(format);
    setShareError(null);
    try {
      await shareResume(app, format);
    } catch (e) {
      setShareError(messageOf(e));
    } finally {
      setSharing(null);
    }
  };
  return (
    <Page footer={
      <><ErrorNote text={shareError ?? error} />
        {pending ? <><T kind="quiet" style={{ textAlign: 'center' }}>{pending} left to review</T><Button title="Accept the rest" busy={busy} onPress={() => run(() => api.acceptAll(app.id))} /></>
          : <><Button title="Share PDF" busy={sharing === 'pdf'} disabled={!!sharing || busy} onPress={() => share('pdf')} />
            <Button kind="plain" title="Share Word file" busy={sharing === 'docx'} disabled={!!sharing || busy} onPress={() => share('docx')} /></>}</>
    }>
      <ScoreCard app={app} busy={busy} run={run} />
      {!bullets.length ? <Card><T>Your bullets already fit this job, so none were rewritten.</T></Card> : null}
      {app.profile.experiences.map(e => {
        const list = bullets.filter(b => b.experienceId === e.id && b.check === 'passed');
        return list.length ? [
          <T key={e.id} kind="heading">{e.title}, {e.employer}</T>,
          ...list.map(b => <BulletCard key={b.id} b={b} busy={busy} decide={(d, text) => run(() => api.decide(app.id, b.id, d, text))} />),
        ] : null;
      })}
      {kept.length ? (
        <Card tone="warn">
          <T kind="heading">Kept as you wrote them</T>
          <T kind="quiet">A rewrite was dropped because it said more than your facts support.</T>
          {kept.map(b => <T key={b.id}>• {b.original}</T>)}
        </Card>
      ) : null}
      <Button kind="danger" title="Delete application" onPress={onDelete} />
    </Page>
  );
}

function BulletCard({ b, busy, decide }: { b: Bullet; busy: boolean; decide: (d: 'accepted' | 'edited' | 'rejected', text?: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = b.userText ?? b.text;
  const missing = [['result', b.x], ['number', b.y], ['method', b.z]].filter(([, v]) => !v).map(([n]) => n);
  return (
    <Card>
      {b.decision !== 'pending' || !b.original || missing.length ? <Row>
        {b.decision !== 'pending' ? <Chip text={{ accepted: 'Accepted', edited: 'Your edit', rejected: b.original ? 'Keeping original' : 'Left out' }[b.decision]} tone={b.decision === 'rejected' ? 'quiet' : 'good'} /> : null}
        {!b.original ? <Chip text="New, from your answers" /> : null}
        {missing.length && b.decision !== 'edited' ? <Chip text="Could be stronger" tone="warn" /> : null}
      </Row> : null}
      {b.original ? <><T kind="label">Before</T><T style={{ color: color.quiet }}>{b.original}</T></> : null}
      <T kind="label">After</T>
      {draft === null ? <T>{text}</T> : <Field label="Edit bullet" value={draft} onChangeText={setDraft} multiline scrollEnabled={false} autoFocus />}
      {missing.length && b.decision !== 'edited' ? <T kind="quiet">Missing a {missing.join(' and a ')}. Edit it if you can add one.</T> : null}
      {b.warning ? <T style={{ color: color.warn }}>{b.warning}</T> : null}
      {draft === null ? (
        <Row>
          {b.decision !== 'accepted' ? <Button kind={b.decision === 'pending' ? 'primary' : 'plain'} title={b.decision === 'edited' ? "Use the app's version" : 'Accept'} disabled={busy} onPress={() => decide('accepted')} /> : null}
          <Button kind="plain" title="Edit" disabled={busy} onPress={() => setDraft(text)} />
          {b.decision !== 'rejected' ? <Button kind="plain" title={b.original ? 'Keep original' : 'Leave out'} disabled={busy} onPress={() => decide('rejected')} /> : null}
        </Row>
      ) : (
        <Row>
          <Button title="Save" busy={busy} disabled={!draft.trim()} onPress={async () => { if (await decide('edited', draft)) setDraft(null); }} />
          <Button kind="plain" title="Cancel" disabled={busy} onPress={() => setDraft(null)} />
        </Row>
      )}
    </Card>
  );
}
