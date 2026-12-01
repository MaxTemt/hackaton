import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { Card, IconBadge, ScreenHeader, SectionTitle } from '../components/ui';
import { computeForecast } from '../domain/forecast';
import { formatMoney, maskIban } from '../utils/format';

export default function ForecastScreen() {
  const { accounts, documents, now } = useApp();
  const f = useMemo(() => computeForecast(documents, accounts, now), [documents, accounts, now]);
  const [open, setOpen] = useState(false);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Финансовый прогноз" back />
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: 30 }}>
        <Card>
          <Text style={type.small}>Общий баланс</Text>
          <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, marginTop: 4 }}>{formatMoney(f.balance)}</Text>
          {f.accounts.map((a) => (
            <Text key={a.number} style={[type.small, { marginTop: 4 }]}>
              {maskIban(a.number)} · {formatMoney(a.balance)}
            </Text>
          ))}
        </Card>

        <SectionTitle>Предстоящие списания</SectionTitle>
        <Card style={{ paddingVertical: 4 }}>
          {f.upcoming.length === 0 && <Text style={[type.small, { paddingVertical: 14 }]}>Известных списаний до {f.horizon} нет.</Text>}
          {f.upcoming.map((u, i) => (
            <View key={u.docId} style={[s.row, i < f.upcoming.length - 1 && s.line]}>
              <IconBadge name="arrow-up" size={34} color={colors.danger} bg={colors.dangerBg} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>{u.counterparty}</Text>
                <Text style={type.small} numberOfLines={1}>
                  {u.date} · {u.purpose}
                </Text>
              </View>
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.danger }}>−{formatMoney(u.amount)}</Text>
            </View>
          ))}
        </Card>

        <View style={[s.result, { backgroundColor: f.enough ? '#D9F5E8' : colors.dangerBg }]}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textSoft }}>Прогнозируемый остаток</Text>
          <Text style={{ fontSize: 32, fontWeight: '800', color: f.enough ? colors.primaryDark : colors.danger, marginTop: 4 }}>
            {formatMoney(f.remaining)}
          </Text>
          <Text style={type.small}>до {f.horizon}</Text>
        </View>

        <Pressable onPress={() => setOpen(!open)} style={s.more}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.textSoft }}>Подробнее</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSoft} />
        </Pressable>

        {open && (
          <Card style={{ marginTop: 10 }}>
            <Text style={s.h}>Как посчитано</Text>
            <Text style={s.p}>
              {formatMoney(f.balance)} − {formatMoney(f.upcomingTotal)} = {formatMoney(f.remaining)}. Расчёт выполняет код приложения, а не языковая модель.
            </Text>
            <Text style={[s.h, { color: colors.warn }]}>Допущения (могут оказаться неверными)</Text>
            {f.assumptions.map((a) => (
              <Text key={a} style={s.p}>
                • {a}
              </Text>
            ))}
            <Text style={[s.h, { color: colors.muted }]}>Чего не хватает</Text>
            {f.gaps.map((a) => (
              <Text key={a} style={s.p}>
                • {a}
              </Text>
            ))}
            {f.drafts.length > 0 && (
              <>
                <Text style={s.h}>Черновики (не учтены)</Text>
                {f.drafts.map((d) => (
                  <Text key={d.docId} style={s.p}>
                    • № {d.docId}, {d.counterparty}, {formatMoney(d.amount)}
                  </Text>
                ))}
              </>
            )}
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  result: { borderRadius: radius.lg, padding: 18, marginTop: 14, alignItems: 'center' },
  more: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, marginTop: 12, paddingVertical: 12, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.border },
  h: { fontSize: 12, fontWeight: '700', color: colors.primary, marginTop: 10, marginBottom: 4 },
  p: { fontSize: 14, lineHeight: 20, color: colors.text },
});
