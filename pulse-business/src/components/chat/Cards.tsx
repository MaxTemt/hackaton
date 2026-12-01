import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, shadow, type } from '../../theme';
import { BankDocument, Forecast, Trace } from '../../types';
import { formatDate, formatMoney, parseDate } from '../../utils/format';
import { StatusChip } from '../ui';

/** Карточка найденной операции (как в референсе) */
export function OperationCard({ doc }: { doc: BankDocument }) {
  return (
    <View style={s.card}>
      <View style={s.top}>
        <View style={s.icon}>
          <Ionicons name="business" size={18} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.amount}>{formatMoney(doc.amount)}</Text>
          <Text style={type.body}>{doc.counterparty}</Text>
        </View>
      </View>
      <Line icon="calendar" text={formatDate(parseDate(doc.execDate ?? doc.docDate))} />
      <Line icon="document-text" text={doc.purpose} />
      <View style={{ marginTop: 8 }}>
        <StatusChip status={doc.status} />
      </View>
    </View>
  );
}

function Line({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={s.line}>
      <Ionicons name={icon} size={15} color={colors.muted} />
      <Text style={[type.body, { fontSize: 14, flex: 1 }]}>{text}</Text>
    </View>
  );
}

/** Короткая сводка прогноза в чате; полная версия — на экране «Финансовый прогноз» */
export function ForecastCard({ forecast, text }: { forecast: Forecast; text: string }) {
  const ok = forecast.enough;
  return (
    <View style={s.card}>
      <View style={[s.verdict, { backgroundColor: ok ? colors.successBg : colors.dangerBg }]}>
        <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={16} color={ok ? colors.success : colors.danger} />
        <Text style={[s.verdictText, { color: ok ? colors.success : colors.danger }]}>
          {ok ? 'Денег хватит' : 'Денег не хватит'}
        </Text>
      </View>
      <Text style={s.amount}>{formatMoney(forecast.remaining)}</Text>
      <Text style={type.small}>прогнозируемый остаток на {forecast.horizon}</Text>
      <Text style={[type.body, { marginTop: 10, fontSize: 14 }]}>{text}</Text>
      {forecast.upcoming.map((u) => (
        <View key={u.docId} style={s.fRow}>
          <Text style={[type.body, { fontSize: 13, flex: 1 }]} numberOfLines={1}>
            {u.counterparty} · {u.date}
          </Text>
          <Text style={{ fontSize: 13, fontWeight: '700', color: colors.danger }}>−{formatMoney(u.amount)}</Text>
        </View>
      ))}
      <View style={s.assume}>
        <Ionicons name="information-circle" size={15} color={colors.warn} />
        <Text style={s.assumeText}>
          Допущение: {forecast.assumptions[0]} {forecast.gaps[0]}
        </Text>
      </View>
    </View>
  );
}

/** «Почему ты так решил?»: факты из API отдельно, допущения и пробелы отдельно (FR-7) */
export function ExplainCard({ trace }: { trace: Trace }) {
  return (
    <View style={s.card}>
      <Text style={[type.h2, { marginBottom: 10 }]}>Как я пришёл к ответу</Text>
      <Block title="Что я сделал">
        {trace.steps.map((st, i) => (
          <Text key={st} style={s.li}>
            {i + 1}. {st}
          </Text>
        ))}
      </Block>
      <Block title="Что получил из банка (факты)" color={colors.success}>
        {trace.facts.map((f) => (
          <Text key={f} style={s.li}>
            • {f}
          </Text>
        ))}
      </Block>
      {trace.assumptions.length > 0 && (
        <Block title="Допущения: могут оказаться неверными" color={colors.warn}>
          {trace.assumptions.map((f) => (
            <Text key={f} style={s.li}>
              • {f}
            </Text>
          ))}
        </Block>
      )}
      {trace.gaps.length > 0 && (
        <Block title="Чего мне не хватило" color={colors.muted}>
          {trace.gaps.map((f) => (
            <Text key={f} style={s.li}>
              • {f}
            </Text>
          ))}
        </Block>
      )}
    </View>
  );
}

function Block({ title, color = colors.primary, children }: { title: string; color?: string; children: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ fontSize: 12, fontWeight: '700', color, marginBottom: 4 }}>{title}</Text>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: colors.border, ...shadow },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  icon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  amount: { fontSize: 22, fontWeight: '800', color: colors.text },
  line: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 6 },
  verdict: { flexDirection: 'row', gap: 6, alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, marginBottom: 8 },
  verdictText: { fontSize: 12, fontWeight: '700' },
  fRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  assume: { flexDirection: 'row', gap: 6, backgroundColor: colors.warnBg, borderRadius: radius.md, padding: 10, marginTop: 12 },
  assumeText: { flex: 1, fontSize: 12, lineHeight: 17, color: '#7A5200' },
  li: { fontSize: 14, lineHeight: 20, color: colors.text, marginBottom: 2 },
});
