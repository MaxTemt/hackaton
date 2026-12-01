import { useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { ClientSummary } from './src/api/types';
import { ChatScreen } from './src/screens/ChatScreen';
import { ClientPickerScreen } from './src/screens/ClientPickerScreen';
import { colors } from './src/theme';

export default function App() {
  const [client, setClient] = useState<ClientSummary | null>(null);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        {client
          ? <ChatScreen key={client.id} client={client} onExit={() => setClient(null)} />
          : <ClientPickerScreen onPick={setClient} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
