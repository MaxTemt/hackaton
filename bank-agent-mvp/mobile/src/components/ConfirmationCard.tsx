import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PaymentCard } from '../api/types';
import { colors, fmtMoney, mask } from '../theme';

type Props = {
  card: PaymentCard;
  active: boolean;            // карточка — актуальный черновик, ожидающий ответа
  busy?: boolean;
  onAnswer: (answer: 'да' | 'нет') => void;
};

/** Карточка подтверждения платежа. Подпись уходит только после нажатия «Да» (или ответа «да» текстом/голосом). */
export function ConfirmationCard({ card, active, busy, onAnswer }: Props) {
  const r = card.requisites;
  const left = useCountdown(active ? card.expiresAt : null);
  const done = card.type === 'payment_result';
  return (
    <View style={[styles.card, done && { borderColor: colors.primary }]}>
      <Text style={styles.title}>{done ? `Платёж № ${card.draftId} отправлен` : `Черновик № ${card.draftId}`}</Text>
      <Text style={styles.amount}>{fmtMoney(r.amount, r.currency)}</Text>
      <Row k="Получатель" v={`${r.recipientName}, УНП ${r.recipientUnp}`} />
      <Row k="Счёт получателя" v={r.recipientAccount} />
      <Row k="Банк" v={`${r.recipientBank} (${r.recipientBic})`} />
      <Row k="Назначение" v={r.purpose} />
      <Row k="Счёт списания" v={`${mask(r.debitAccount)}${card.balance ? ` · баланс ${fmtMoney(card.balance.balance)}` : ''}`} />
      <Row k="Дата / номер" v={`${r.docDate} / ${r.docNumber}`} />
      {card.bankStatus && <Row k="Статус в банке" v={card.bankStatus.name} />}
      {card.warnings.map((w) => (
        <View key={w} style={styles.warn}><Text style={styles.warnText}>⚠ {w}</Text></View>
      ))}
      {active && !done && (
        <>
          <Text style={styles.hint}>
            Платёж не уйдёт без вашего подтверждения{left !== null ? ` · осталось ${left} с` : ''}
          </Text>
          <View style={styles.buttons}>
            <Pressable disabled={busy} onPress={() => onAnswer('нет')} style={[styles.btn, styles.no]}>
              <Text style={[styles.btnText, { color: colors.danger }]}>Нет</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={() => onAnswer('да')} style={[styles.btn, styles.yes]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={[styles.btnText, { color: '#fff' }]}>Да, отправить</Text>}
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.k}>{k}</Text>
      <Text style={styles.v}>{v}</Text>
    </View>
  );
}

function useCountdown(expiresAt: string | null): number | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  if (!expiresAt) return null;
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000));
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 6, marginTop: 6 },
  title: { fontSize: 13, color: colors.muted },
  amount: { fontSize: 24, fontWeight: '700', color: colors.text, marginBottom: 4 },
  row: { flexDirection: 'row', gap: 8 },
  k: { width: 118, color: colors.muted, fontSize: 13 },
  v: { flex: 1, color: colors.text, fontSize: 13 },
  warn: { backgroundColor: colors.warnBg, borderRadius: 8, padding: 8 },
  warnText: { color: colors.warn, fontSize: 13 },
  hint: { color: colors.muted, fontSize: 12, marginTop: 4 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 6 },
  btn: { flex: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  yes: { backgroundColor: colors.primary },
  no: { backgroundColor: colors.dangerBg },
  btnText: { fontSize: 16, fontWeight: '600' },
});
