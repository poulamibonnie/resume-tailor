import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api, messageOf, signIn, signUp } from '../api';
import { Google } from '../components/Google';
import { Button, Card, ErrorNote, Field, Page, T } from '../components/ui';

export default function Login() {
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [google, setGoogle] = useState<boolean | 'unknown'>(false);
  const checkGoogle = useCallback(() => { api.status().then(s => setGoogle(s.google), () => setGoogle('unknown')); }, []);
  useFocusEffect(checkGoogle);

  const submit = async () => {
    if (creating && password !== again) return setError('The two passwords are different.');
    setBusy(true);
    setError(null);
    try {
      await (creating ? signUp : signIn)(email, password);
      router.dismissTo('/');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const swap = () => { setCreating(!creating); setAgain(''); setError(null); };
  const secret = { secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false, autoComplete: creating ? 'new-password' : 'current-password' } as const;

  return (
    <Page>
      <Card>
        <T kind="heading">{creating ? 'Create an account' : 'Sign in'}</T>
        <T>{creating ? 'Your resume and applications are kept separate from other people who use this PC.' : 'First time here? Create an account below.'}</T>
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" />
        <Field label={creating ? 'Password, at least 10 characters' : 'Password'} value={password} onChangeText={setPassword} {...secret} />
        {creating ? <Field label="Password again" value={again} onChangeText={setAgain} {...secret} /> : null}
        <Button title={creating ? 'Create account' : 'Sign in'} onPress={submit} busy={busy} disabled={!email.trim() || !password || (creating && !again)} />
      </Card>
      <ErrorNote text={error} />
      {google === 'unknown' ? <><T kind="quiet">Your PC did not answer, so some ways to sign in may be missing.</T><Button kind="plain" title="Try again" onPress={checkGoogle} /></>
        : google ? <Google onDone={() => router.dismissTo('/')} /> : null}
      <Button kind="plain" title={creating ? 'I already have an account' : 'Create an account'} disabled={busy} onPress={swap} />
      <Button kind="plain" title="Connection" disabled={busy} onPress={() => router.push('/connect')} />
      <T kind="quiet">{creating
        ? 'Choose a password you do not use anywhere else. The connection to your PC is not encrypted, so use trusted home Wi-Fi only.'
        : 'Forgot your password? Run reset-password.cmd on the PC.'}</T>
    </Page>
  );
}
