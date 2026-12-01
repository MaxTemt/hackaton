import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { colors, radius, space, type } from '../theme';
import { RootStackParamList } from '../navigation/types';

const STATUS = {
  ok: { label: 'Успешно', color: colors.success, icon: 'checkmark-circle' as const },
  empty: { label: 'Данных нет', color: colors.warn, icon: 'alert-circle' as const },
  error: { label: 'Ошибка', color: colors.danger, icon: 'close-circle' as const },
};

/** Шторка «Источники»: откуда агент взял данные (как в референсе) */
export default function SourcesScreen() {
  const { trace } = useRoute<RouteProp<RootStackParamList, 'Sources'>>().params;
  const nav = useNavigation();
  const st = STATUS[trace.status];

  return (
    <View style={{ flex: 1, backgroundColor: colors.white }}>
      <View style={s.grab} />
      <View style={s.head}>
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text }}>Источники</Text>
        <Pressable onPress={() => nav.goBack()} hitSlop={12}>
          <Ionicons name="close" size={24} color={colors.text} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: 40 }}>
        <View style={s.block}>
          <View style={s.badge}>
            <Text style={s.badgeText}>API</Text>
          </View>
          <Item label="Источник" value="Банк. API документов" />
          <Item label="Endpoint" value={trace.endpoint} />
          {trace.documentId && <Item label="ID документа" value={String(trace.documentId)} />}
          {trace.httpStatus && <Item label="Код ответа" value={String(trace.httpStatus)} />}
          {trace.requestId && <Item label="X-Request-ID" value={trace.requestId} />}
          <Text style={type.label}>Статус</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <Ionicons name={st.icon} size={18} color={st.color} />
            <Text style={{ fontSize: 14, fontWeight: '700', color: st.color }}>{st.label}</Text>
          </View>
        </View>

        <Text style={s.h}>Ход выполнения</Text>
        {trace.steps.map((t, i) => (
          <View key={t} style={s.step}>
            <View style={s.num}>
              <Text style={{ fontSize: 11, fontWeight: '700', color: colors.primaryDark }}>{i + 1}</Text>
            </View>
            <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: colors.text }}>{t}</Text>
          </View>
        ))}
        <Text style={[type.small, { marginTop: 8 }]}>Время выполнения: {(trace.durationMs / 1000).toFixed(1).replace('.', ',')} сек</Text>

        <View style={s.info}>
          <Ionicons name="information-circle" size={20} color={colors.info} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>Важно знать</Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: colors.textSoft, marginTop: 2 }}>
              Данные получены из банковской системы. Информация актуальна на {trace.asOf}.
              {trace.assumptions.length > 0 ? ` Допущение: ${trace.assumptions.join(' ')}` : ''}
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={type.label}>{label}</Text>
      <Text style={{ fontSize: 14, color: colors.text, marginTop: 2 }}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 14 },
  block: { backgroundColor: colors.bg, borderRadius: radius.lg, padding: 16 },
  badge: { alignSelf: 'flex-start', backgroundColor: colors.mintStrong, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, marginBottom: 12 },
  badgeText: { fontSize: 11, fontWeight: '800', color: colors.primaryDark },
  h: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 20, marginBottom: 10 },
  step: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginBottom: 8 },
  num: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  info: { flexDirection: 'row', gap: 10, backgroundColor: colors.infoBg, borderRadius: radius.md, padding: 14, marginTop: 18 },
});
