import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { useState } from 'react';
import { api, messageOf } from '../api';
import { Button, ErrorNote, Field, Page, T } from '../components/ui';

export default function NewApplication() {
  const [id] = useState(randomUUID); // Sent again on a repeated tap, so the job is only analyzed once.
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.createApplication(id, text);
      router.replace({ pathname: '/application/[id]', params: { id } });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Page footer={<Button title="Check my match" onPress={submit} busy={busy} disabled={text.trim().length < 200} />}>
      <ErrorNote text={error} />
      <T>Copy the whole posting, including requirements and skills.</T>
      <Field label="Job description" value={text} onChangeText={setText} multiline scrollEnabled={false} style={{ minHeight: 280 }} placeholder="Paste the job description" />
    </Page>
  );
}
