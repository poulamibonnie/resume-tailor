import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { color } from '../components/ui';

export default function Layout() {
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerTintColor: color.accent, headerStyle: { backgroundColor: color.page }, headerTitleStyle: { color: color.ink }, headerShadowVisible: false, contentStyle: { backgroundColor: color.page } }}>
        <Stack.Screen name="index" options={{ title: 'Applications' }} />
        <Stack.Screen name="connect" options={{ title: 'Connect to your PC' }} />
        <Stack.Screen name="login" options={{ title: 'Your account' }} />
        <Stack.Screen name="profile" options={{ title: 'Your profile' }} />
        <Stack.Screen name="new" options={{ title: 'New application' }} />
        <Stack.Screen name="application/[id]" options={{ title: 'Application' }} />
      </Stack>
    </>
  );
}
