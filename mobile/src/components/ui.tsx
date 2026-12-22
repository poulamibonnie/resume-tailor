import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TextInputProps, TextProps } from 'react-native';

export const color = {
  page: '#F4F5F2', card: '#FFFFFF', ink: '#18221E', quiet: '#5C6862', line: '#DDE2DD',
  accent: '#17624A', accentSoft: '#E2F0EA', warn: '#8A5200', warnSoft: '#FFF1D9', bad: '#A32A22', badSoft: '#FBE7E5',
};

export function Page({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <View style={{ flex: 1, backgroundColor: color.page }}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
        {children}
      </ScrollView>
      {footer ? <View style={s.footer}>{footer}</View> : null}
    </View>
  );
}

type Kind = 'body' | 'title' | 'heading' | 'quiet' | 'label';
export function T({ kind = 'body', style, ...rest }: TextProps & { kind?: Kind }) {
  return <Text accessibilityRole={kind === 'title' || kind === 'heading' ? 'header' : undefined} {...rest} style={[s[kind], style]} />;
}

export const Card = ({ children, tone }: { children: ReactNode; tone?: 'accent' | 'warn' | 'bad' }) => (
  <View style={[s.card, tone === 'accent' && s.toneAccent, tone === 'warn' && s.toneWarn, tone === 'bad' && s.toneBad]}>{children}</View>
);

export function Button({ title, onPress, kind = 'primary', busy, disabled }: { title: string; onPress: () => void; kind?: 'primary' | 'plain' | 'danger'; busy?: boolean; disabled?: boolean }) {
  const off = busy || disabled;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
      style={({ pressed }) => [s.button, kind === 'primary' ? s.primary : s.secondary, (pressed || off) && { opacity: 0.55 }]}>
      {busy ? <ActivityIndicator color={kind === 'primary' ? '#fff' : color.accent} />
        : <Text style={[s.buttonText, { color: kind === 'primary' ? '#fff' : kind === 'danger' ? color.bad : color.accent }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, style, ...rest }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 4 }}>
      <T kind="label">{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor="#7D8883" {...rest} style={[s.input, rest.multiline && s.multiline, style]} />
    </View>
  );
}

export function Chip({ text, tone = 'quiet', onPress, hint }: { text: string; tone?: 'good' | 'warn' | 'bad' | 'quiet'; onPress?: () => void; hint?: string }) {
  const [bg, fg] = { good: [color.accentSoft, color.accent], warn: [color.warnSoft, color.warn], bad: [color.badSoft, color.bad], quiet: ['#ECEFEC', color.quiet] }[tone];
  const label = <Text style={{ color: fg, fontSize: 13, fontWeight: '600' }}>{text}</Text>;
  return onPress
    ? <Pressable hitSlop={8} accessibilityRole="button" accessibilityHint={hint} onPress={onPress} style={[s.chip, { backgroundColor: bg }]}>{label}</Pressable>
    : <View style={[s.chip, { backgroundColor: bg }]}>{label}</View>;
}

export const Row = ({ children }: { children: ReactNode }) => <View style={s.row}>{children}</View>;
export const ErrorNote = ({ text }: { text: string | null }) => (text ? <Card tone="bad"><T style={{ color: color.bad }}>{text}</T></Card> : null);
export const Working = ({ text }: { text: string }) => (
  <View accessibilityLiveRegion="polite" style={{ alignItems: 'center', gap: 14, paddingVertical: 48 }}>
    <ActivityIndicator size="large" color={color.accent} />
    <T style={{ textAlign: 'center' }}>{text}</T>
  </View>
);

const s = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40, gap: 14 },
  footer: { padding: 16, paddingBottom: 30, gap: 8, backgroundColor: color.card, borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  body: { fontSize: 16, lineHeight: 22, color: color.ink },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700', color: color.ink },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '600', color: color.ink },
  quiet: { fontSize: 14, lineHeight: 20, color: color.quiet },
  label: { fontSize: 13, fontWeight: '600', color: color.quiet },
  card: { backgroundColor: color.card, borderRadius: 14, padding: 16, gap: 10 },
  toneAccent: { backgroundColor: color.accentSoft }, toneWarn: { backgroundColor: color.warnSoft }, toneBad: { backgroundColor: color.badSoft },
  button: { minHeight: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  primary: { backgroundColor: color.accent }, secondary: { borderWidth: 1, borderColor: color.line, backgroundColor: color.card },
  buttonText: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  input: { fontSize: 16, color: color.ink, backgroundColor: '#FAFBFA', borderWidth: 1, borderColor: color.line, borderRadius: 10, padding: 12 },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  chip: { borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5, alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
});
