import { useState } from 'react';
import { api } from '../api';
import type { Shared } from './Report';
import { Button, Card, ErrorNote, Field, Page, T } from './ui';

export function Questions({ app, busy, error, run, onClose }: Shared & { onClose: () => void }) {
  const asked = app.gaps!.filter(g => g.question && g.status !== 'reported');
  const gap = asked.find(g => g.status === 'open')!;
  const [text, setText] = useState('');
  const bullet = app.profile.experiences.flatMap(e => e.bullets).find(b => b.id === gap.bulletId);

  const send = async (answer: string | null) => {
    if (await run(() => api.answer(app.id, gap.id, answer))) setText('');
  };
  return (
    <Page>
      <T kind="quiet">Question {asked.filter(g => g.status !== 'open').length + 1} of {asked.length}   Match score {app.scoreNow?.total}</T>
      <Card>
        {bullet ? <T kind="quiet">“{bullet.text}”</T> : null}
        <T kind="heading">{gap.question}</T>
        <Field key={gap.id} label="Your answer" value={text} onChangeText={setText} multiline scrollEnabled={false} style={{ minHeight: 110 }} editable={!busy} placeholder="Say it in your own words" />
        <Button title="Save answer" onPress={() => send(text)} busy={busy} disabled={!text.trim()} />
        {gap.quickReplies.map(q => <Button key={q} kind="plain" title={q} disabled={busy} onPress={() => send(q)} />)}
        <Button kind="plain" title="Skip" disabled={busy} onPress={() => send(null)} />
      </Card>
      <ErrorNote text={error} />
      <T kind="quiet">Only include what you could explain in an interview. Answers are saved to your profile for next time.</T>
      <Button kind="plain" title="Back to the report" disabled={busy} onPress={onClose} />
    </Page>
  );
}
