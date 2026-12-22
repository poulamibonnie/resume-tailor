import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { connect, loadConnection, messageOf } from '../api';
import { Button, Card, ErrorNote, Field, Page, T } from '../components/ui';

export default function Connect() {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { loadConnection().then(c => { if (c) { setAddress(c.address); setCode(c.code); } }); }, []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await connect(address, code);
      router.dismissTo('/');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page>
      <Card>
        <T>Start the server on your PC. Its window shows an address and an access code.</T>
        <Field label="Address" value={address} onChangeText={setAddress} placeholder="192.168.1.20:8787" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Field label="Access code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
        <Button title="Connect" onPress={submit} busy={busy} disabled={!address.trim() || !code.trim()} />
      </Card>
      <ErrorNote text={error} />
      <T kind="quiet">Use your home Wi-Fi. The connection to your PC is not encrypted, so avoid public networks. If iOS asks to find devices on your local network, tap Allow.</T>
    </Page>
  );
}
