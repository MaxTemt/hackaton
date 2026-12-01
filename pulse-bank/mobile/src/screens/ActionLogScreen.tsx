import React from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { Button, Card, ScreenHeader } from '../components/ui';
import { formatTime } from '../utils/format';
import { CONFIG } from '../config';

const ICON = { ok: 'checkmark-circle', warn: 'alert-circle', error: 'close-circle' } as const;
const COLOR = { ok: colors.success, warn: colors.warn, error: colors.danger };

export default function ActionLogScreen() {
  const { log } = useApp();

  /** Экспорт в формате п. 9.2 ТЗ: одна JSON-запись на событие */
  const exportLog = () => {
    const lines = [...log]
      .reverse()
      .map((e) =>
        JSON.stringify({
          timestamp: new Date(e.time).toISOString(),
          sessionId: 's-0001',
          scenarioId: e.scenarioId,
          clientId: CONFIG.CLIENT_ID,
          eventType: e.type,
          status: e.status,
          title: e.title,
          detail: e.detail,
          ...e.extra,
        }),
      )
      .join('\n');
    Share.share({ message: lines, title: 'Журнал действий агента' });
  };

  const scenarios = new Set(log.map((e) => e.scenarioId)).size;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Журнал действий" back />
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: 30 }}>
        {log.length === 0 ? (
          <Text style={[type.small, { textAlign: 'center', marginTop: 40 }]}>
            Пока пусто. Задайте помощнику вопрос, и здесь появится каждый его шаг.
          </Text>
        ) : (
          <>
            <Card style={{ paddingVertical: 6 }}>
              {log.map((e, i) => (
                <View key={e.id} style={[s.row, i < log.length - 1 && s.line]}>
                  <Ionicons name={ICON[e.status]} size={22} color={COLOR[e.status]} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{e.title}</Text>
                    {e.detail && <Text style={type.small}>{e.detail}</Text>}
                    <Text style={[type.label, { marginTop: 2 }]}>{e.scenarioId} · {e.type}</Text>
                  </View>
                  <Text style={type.small}>{formatTime(e.time)}</Text>
                </View>
              ))}
            </Card>
            <View style={s.total}>
              <Ionicons name="information-circle" size={20} color={colors.info} />
              <Text style={{ flex: 1, fontSize: 13, color: colors.text }}>
                Итого: {log.length} событий, сценариев: {scenarios}
              </Text>
            </View>
            <Button label="Поделиться журналом (JSON)" variant="soft" icon="share-outline" onPress={exportLog} style={{ marginTop: 12 }} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 12 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  total: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.infoBg, borderRadius: 14, padding: 14, marginTop: 14 },
});
