import { View } from 'react-native';
import type { Application } from '../api';
import { Card, color, T } from './ui';

export function ScoreCard({ app }: { app: Application }) {
  const now = app.scoreNow, before = app.scoreBefore;
  if (!now || !before) return null;
  return (
    <Card>
      <T kind="label">Job Match Score</T>
      <T style={{ fontSize: 44, lineHeight: 50, fontWeight: '700', color: color.accent, fontVariant: ['tabular-nums'] }}>{now.total}</T>
      {now.total !== before.total ? <T kind="quiet">Your resume started at {before.total}</T> : null}
      {now.components.map(c => (
        <View key={c.name} accessible accessibilityLabel={`${c.name}: ${Math.round(c.value * 100)} percent`} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T kind="quiet">{c.name}</T><T kind="quiet">{Math.round(c.value * 100)}%</T></View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: color.line }}><View style={{ height: 6, borderRadius: 3, width: `${Math.round(c.value * 100)}%`, backgroundColor: color.accent }} /></View>
        </View>
      ))}
      <T kind="quiet">This is the app's own estimate. Employers' systems each score differently, and some do not score at all.</T>
    </Card>
  );
}
