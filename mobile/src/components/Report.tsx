import { Alert, View } from 'react-native';
import { api } from '../api';
import type { Application, Level, Requirement } from '../api';
import { ScoreCard } from './ScoreCard';
import { Button, Card, Chip, ErrorNote, Page, Row, T } from './ui';

export type Shared = { app: Application; busy: boolean; error: string | null; run: (send: () => Promise<Application>) => Promise<boolean> };
const LEVELS: Level[] = ['required', 'core', 'preferred', 'eligibility'];
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export function Report({ app, busy, error, run, onAsk, onDelete }: Shared & { onAsk: () => void; onDelete: () => void }) {
  const open = app.gaps?.filter(g => g.status === 'open') ?? [];
  const strength = (r: Requirement) => app.match?.matches.find(m => m.requirementId === r.id)?.strength ?? 'missing';
  const scored = app.requirements.filter(r => r.level !== 'eligibility');
  const eligibility = app.requirements.filter(r => r.level === 'eligibility');
  const changeLevel = (r: Requirement) => Alert.alert('How important is this?', r.text, [
    ...LEVELS.map(level => ({ text: `${cap(level)}${level === r.level ? ' (now)' : ''}`, onPress: () => { void run(() => api.changeRequirement(app.id, r.id, { level })); } })),
    { text: 'Cancel', style: 'cancel' as const },
  ]);
  const generate = () => run(() => api.generate(app.id));

  return (
    <Page footer={open.length ? (
      <><Button title={`Answer ${open.length} ${open.length === 1 ? 'question' : 'questions'} to improve it`} onPress={onAsk} disabled={busy} />
        <Button kind="plain" title="Skip questions and write my resume" onPress={generate} busy={busy} /></>
    ) : <Button title="Write my resume" onPress={generate} busy={busy} />}>
      <ErrorNote text={error} />
      <ScoreCard app={app} busy={busy} run={run} />
      <Card>
        <T kind="heading">What the job asks for</T>
        <T kind="quiet">Tap a level if the app judged it wrong.</T>
        {scored.map(r => {
          const s = strength(r);
          const metByOther = s === 'missing' && !!r.group && scored.some(o => o.group === r.group && strength(o) !== 'missing');
          return (
            <View key={r.id} style={{ gap: 6, paddingVertical: 4 }}>
              <T>{r.text}</T>
              <Row>
                {metByOther ? <Chip text="Not needed" />
                  : <Chip text={{ shown: r.kind === 'qualification' ? 'On your resume' : 'Shown in your work', listed: 'Only listed', missing: 'Not found' }[s]} tone={{ shown: 'good' as const, listed: 'warn' as const, missing: 'bad' as const }[s]} />}
                <Chip text={cap(r.level)} hint="Changes how important this requirement is" onPress={() => changeLevel(r)} />
                {r.group ? <T kind="quiet">One of several options</T> : null}
              </Row>
            </View>
          );
        })}
      </Card>
      {app.gaps?.some(g => g.type === 'true_gap') ? (
        <Card>
          <T kind="heading">Gaps the app will not fill</T>
          {app.gaps.filter(g => g.type === 'true_gap').map(g => (
            <View key={g.id}><T>{app.requirements.find(r => r.id === g.requirementId)?.text}</T><T kind="quiet">{g.note}</T></View>
          ))}
        </Card>
      ) : null}
      {eligibility.length ? (
        <Card>
          <T kind="heading">Check for yourself</T>
          <T kind="quiet">Private notes. They are never scored or added to your resume.</T>
          {eligibility.map(r => (
            <View key={r.id} style={{ gap: 6, paddingVertical: 4 }}>
              <T>{r.text}</T>
              <Row>
                <Chip text={r.eligible === true ? '✓ Yes' : 'Yes'} tone={r.eligible === true ? 'good' : 'quiet'} onPress={() => { void run(() => api.changeRequirement(app.id, r.id, { eligible: true })); }} />
                <Chip text={r.eligible === false ? '✓ No' : 'No'} tone={r.eligible === false ? 'bad' : 'quiet'} onPress={() => { void run(() => api.changeRequirement(app.id, r.id, { eligible: false })); }} />
                <Chip text="Not eligibility? Change" onPress={() => changeLevel(r)} />
              </Row>
            </View>
          ))}
        </Card>
      ) : null}
      <Button kind="danger" title="Delete application" onPress={onDelete} />
    </Page>
  );
}
