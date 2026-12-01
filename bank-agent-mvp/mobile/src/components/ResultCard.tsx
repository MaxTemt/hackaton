import { StyleSheet, Text, View } from 'react-native';
import type { BalancesCard, Card, CounterpartiesCard, ForecastCard, OperationCard } from '../api/types';
import { colors, fmtMoney, mask } from '../theme';

/** Карточки результатов (кроме платёжной — она в ConfirmationCard). */
export function ResultCard({ card }: { card: Card }) {
  switch (card.type) {
    case 'operation': return <Operation c={card} />;
    case 'balances': return <Balances c={card} />;
    case 'forecast': return <Forecast c={card} />;
    case 'counterparties': return <Counterparties c={card} />;
    default: return null;
  }
}

function Operation({ c }: { c: OperationCard }) {
  return (
    <View style={s.card}>
      <Text style={s.muted}>Документ {c.documentId} · {c.status.name}</Text>
      <Text style={s.big}>{fmtMoney(c.amount, c.currency)}</Text>
      <Text style={s.text}>{c.recipientName} · {c.date}</Text>
      <Text style={s.muted} numberOfLines={2}>{c.purpose}</Text>
    </View>
  );
}

function Balances({ c }: { c: BalancesCard }) {
  return (
    <View style={s.card}>
      {c.accounts.map((a) => (
        <View key={a.accountNumber} style={s.line}><Text style={s.text}>{mask(a.accountNumber)}</Text><Text style={s.text}>{fmtMoney(a.balance, a.currency)}</Text></View>
      ))}
      {c.failed.map((f) => (
        <View key={f.accountNumber} style={s.line}><Text style={s.text}>{mask(f.accountNumber)}</Text><Text style={[s.text, { color: colors.danger }]}>нет данных</Text></View>
      ))}
      <View style={[s.line, s.total]}><Text style={s.bold}>Итого{c.complete ? '' : ' (неполно)'}</Text><Text style={s.bold}>{fmtMoney(c.total)}</Text></View>
    </View>
  );
}

function Forecast({ c }: { c: ForecastCard }) {
  const color = !c.complete ? colors.warn : c.verdict === 'Хватит' ? colors.primary : colors.danger;
  return (
    <View style={s.card}>
      <Text style={[s.big, { color }]}>{c.verdict}</Text>
      <View style={s.line}><Text style={s.text}>Баланс сейчас</Text><Text style={s.text}>{fmtMoney(c.balancesTotal)}</Text></View>
      <View style={s.line}><Text style={s.text}>Известные списания</Text><Text style={s.text}>−{fmtMoney(c.knownDebitsTotal)}</Text></View>
      <View style={[s.line, s.total]}><Text style={s.bold}>Остаток на {c.horizon.split('-').reverse().join('.')}</Text><Text style={[s.bold, { color }]}>{fmtMoney(c.remaining)}</Text></View>
      {c.pessimisticRemaining && (
        <Text style={s.muted}>Если месяц повторит прошлый: {fmtMoney(c.pessimisticRemaining)} (допущение)</Text>
      )}
    </View>
  );
}

function Counterparties({ c }: { c: CounterpartiesCard }) {
  return (
    <View style={s.card}>
      {c.items.map((i) => (
        <View key={i.id} style={{ marginBottom: 4 }}>
          <Text style={s.bold}>{i.name}</Text>
          <Text style={s.muted}>УНП {i.unp} · {i.accounts.map(mask).join(', ')}</Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 12, gap: 4, marginTop: 6 },
  big: { fontSize: 22, fontWeight: '700', color: colors.text },
  text: { fontSize: 14, color: colors.text },
  bold: { fontSize: 14, fontWeight: '700', color: colors.text },
  muted: { fontSize: 12, color: colors.muted },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
  total: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6, marginTop: 4 },
});
