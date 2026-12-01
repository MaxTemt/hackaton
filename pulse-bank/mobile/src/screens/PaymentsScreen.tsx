import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { colors, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { Card, IconBadge, ScreenHeader, SectionTitle, StatusChip } from '../components/ui';
import { formatMoney } from '../utils/format';

export default function PaymentsScreen() {
  const nav = useNavigation<any>();
  const { counterparties, documents } = useApp();
  const ask = (text: string) => nav.navigate('Tabs', { screen: 'Assistant', params: { ask: text, nonce: Date.now() } });
  const pending = documents.filter((d) => d.status === 'ACCEPTED' || d.status === 'READY' || d.status === 'SECOND_SIGN');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Платежи" />
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: 30 }}>
        <Pressable onPress={() => ask('Создай платёж')}>
          <Card style={s.row}>
            <IconBadge name="add-circle" />
            <View style={{ flex: 1 }}>
              <Text style={type.h2}>Новый платёж</Text>
              <Text style={type.small}>Скажите помощнику, кому и сколько</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Card>
        </Pressable>

        <View style={s.note}>
          <Ionicons name="shield-checkmark" size={18} color={colors.primary} />
          <Text style={s.noteText}>Любой платёж подтверждается в чате с помощником. Без вашего «да» ничего не уходит в банк.</Text>
        </View>

        <SectionTitle>Повторить платёж</SectionTitle>
        <Card style={{ paddingVertical: 4 }}>
          {counterparties.map((c, i) => {
            const last = documents.find((d) => d.unp === c.unp && d.status === 'EXECUTED');
            return (
              <Pressable key={c.id} onPress={() => ask(`Повтори последний платёж ${c.name}`)} style={[s.row, { paddingVertical: 12 }, i < counterparties.length - 1 && s.line]}>
                <IconBadge name="repeat" size={36} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>{c.name}</Text>
                  <Text style={type.small}>{last ? `Последний: ${formatMoney(last.amount)}` : 'Платежей ещё не было'}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            );
          })}
        </Card>

        {pending.length > 0 && (
          <>
            <SectionTitle>Ожидают исполнения</SectionTitle>
            <Card style={{ paddingVertical: 4 }}>
              {pending.map((d, i) => (
                <Pressable key={d.id} onPress={() => nav.navigate('DocumentDetail', { id: d.id })} style={[s.row, { paddingVertical: 12 }, i < pending.length - 1 && s.line]}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>{d.counterparty}</Text>
                    <StatusChip status={d.status} />
                  </View>
                  <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>−{formatMoney(d.amount)}</Text>
                </Pressable>
              ))}
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  note: { flexDirection: 'row', gap: 10, backgroundColor: colors.mint, borderRadius: 14, padding: 12, marginTop: 12 },
  noteText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.primaryDark },
});
