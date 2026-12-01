import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../api/client';
import type { ClientSummary } from '../api/types';
import { API_URL } from '../config';
import { colors } from '../theme';

/** Выбор синтетического клиента — имитация входа (в реальном ДБО клиент берётся из авторизации). */
export function ClientPickerScreen({ onPick }: { onPick: (c: ClientSummary) => void }) {
  const [clients, setClients] = useState<ClientSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api.clients().then(setClients).catch((e: Error) => setError(e.message));
  };
  useEffect(load, []);

  return (
    <View style={styles.wrap}>
      <Text style={styles.h1}>Бизнес-ассистент</Text>
      <Text style={styles.sub}>Выберите клиента (тестовые данные)</Text>
      {error && (
        <Pressable onPress={load} style={styles.err}>
          <Text style={{ color: colors.danger }}>{error}</Text>
          <Text style={{ color: colors.info, marginTop: 4 }}>Повторить · {API_URL}</Text>
        </Pressable>
      )}
      {!clients && !error && <ActivityIndicator style={{ marginTop: 24 }} />}
      <FlatList
        data={clients ?? []}
        keyExtractor={(c) => String(c.id)}
        renderItem={({ item }) => (
          <Pressable onPress={() => onPick(item)} style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.meta}>{item.type ?? '—'} · {item.id} · счетов: {item.accounts}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 16, backgroundColor: colors.bg },
  h1: { fontSize: 26, fontWeight: '700', color: colors.text },
  sub: { color: colors.muted, marginBottom: 12 },
  err: { backgroundColor: colors.dangerBg, padding: 12, borderRadius: 10, marginBottom: 12 },
  item: { backgroundColor: colors.card, borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: colors.border },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { fontSize: 12, color: colors.muted, marginTop: 2 },
});
