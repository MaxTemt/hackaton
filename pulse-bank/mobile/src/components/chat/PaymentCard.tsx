import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, shadow, type } from '../../theme';
import { useApp } from '../../store/AppStore';
import { Button } from '../ui';
import { formatMoney, maskIban } from '../../utils/format';
import { PaymentDraft } from '../../types';

function useCountdown(expiresAt: number, active: boolean) {
  const calc = () => Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    if (!active) return;
    setLeft(calc());
    const i = setInterval(() => setLeft(calc()), 1000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt, active]);
  return left;
}

const STAGE_UI: Record<
  PaymentDraft['stage'],
  { label: string; color: string; bg: string; icon: React.ComponentProps<typeof Ionicons>['name'] }
> = {
  AWAITING_CONFIRMATION: { label: 'Черновик · не отправлен', color: colors.warn, bg: colors.warnBg, icon: 'document-text' },
  SENDING: { label: 'Отправляю в банк…', color: colors.info, bg: colors.infoBg, icon: 'paper-plane' },
  SENT: { label: 'Отправлен · Принят банком', color: colors.success, bg: colors.successBg, icon: 'checkmark-circle' },
  CANCELLED: { label: 'Отменён · ничего не отправлено', color: colors.muted, bg: '#EEF2F0', icon: 'close-circle' },
  EXPIRED: { label: 'Время истекло · не отправлен', color: colors.muted, bg: '#EEF2F0', icon: 'timer' },
};

/** Карточка подтверждения платежа ВНУТРИ чата. Живёт по состоянию черновика из стора. */
export function PaymentCard({ draftId, text }: { draftId: number; text: string }) {
  const { drafts, confirmPayment, declinePayment } = useApp();
  const d = drafts[draftId];
  const awaiting = d?.stage === 'AWAITING_CONFIRMATION';
  const left = useCountdown(d?.expiresAt ?? 0, awaiting);
  if (!d) return null;
  const ui = STAGE_UI[d.stage];
  const final = d.stage === 'SENT' || d.stage === 'CANCELLED' || d.stage === 'EXPIRED';
  const mm = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;

  return (
    <View style={[s.card, final && d.stage !== 'SENT' && { opacity: 0.85 }]}>
      <View style={[s.stage, { backgroundColor: ui.bg }]}>
        <Ionicons name={ui.icon} size={14} color={ui.color} />
        <Text style={[s.stageText, { color: ui.color }]}>{ui.label}</Text>
      </View>

      <Text style={s.amount}>{formatMoney(d.amount)}</Text>

      <Row icon="business" label="Получатель" value={d.counterparty} />
      <Row icon="finger-print" label="УНП" value={d.unp} />
      <Row icon="card" label="Счёт получателя" value={maskIban(d.account)} />
      <Row icon="home" label="Банк · БИК" value={`${d.bankName} · ${d.bic}`} />
      <Row icon="document-text" label="Назначение" value={d.purpose} />
      <Row icon="wallet" label="Списать со счёта" value={`${maskIban(d.payerAccount)} · ${formatMoney(d.payerBalance)}`} />
      <Row icon="calendar" label="Дата · очередность" value={`${d.docDate} · ${d.urgency}`} last />

      {d.warnings.map((w) => (
        <View key={w} style={s.warn}>
          <Ionicons name="warning" size={16} color={colors.warn} />
          <Text style={s.warnText}>{w}</Text>
        </View>
      ))}

      {awaiting && (
        <>
          <Text style={s.lead}>{text}</Text>
          <Button label="Подтвердить платёж" icon="shield-checkmark" onPress={() => confirmPayment(d.id)} />
          <Button label="Отменить" variant="outline" onPress={() => declinePayment(d.id)} style={{ marginTop: 8 }} />
          <Text style={s.hint}>
            Осталось {mm}. Можно ответить и в чате: «да», «подтверждаю» или «отправляй».
          </Text>
        </>
      )}

      {d.stage === 'SENDING' && <Button label="Отправляю в банк…" loading onPress={() => {}} />}
      {d.stage === 'SENT' && (
        <Text style={[s.hint, { color: colors.success, marginTop: 10 }]}>
          Документ № {d.id}. Подтверждение записано в журнал.
        </Text>
      )}
    </View>
  );
}

function Row({
  icon,
  label,
  value,
  last,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
  last?: boolean;
}) {
  return (
    <View style={[s.row, !last && s.rowLine]}>
      <Ionicons name={icon} size={16} color={colors.primary} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text style={type.label}>{label}</Text>
        <Text style={s.value}>{value}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: radius.lg, padding: 16, borderWidth: 1, borderColor: colors.border, ...shadow },
  stage: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  stageText: { fontSize: 12, fontWeight: '700' },
  amount: { fontSize: 30, fontWeight: '800', color: colors.text, marginVertical: 12 },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 8 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  value: { fontSize: 14, color: colors.text, marginTop: 1 },
  warn: { flexDirection: 'row', gap: 8, backgroundColor: colors.warnBg, borderRadius: radius.md, padding: 10, marginTop: 12 },
  warnText: { flex: 1, fontSize: 13, lineHeight: 18, color: '#7A5200' },
  lead: { fontSize: 14, fontWeight: '600', color: colors.text, marginTop: 14, marginBottom: 10 },
  hint: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 10, lineHeight: 17 },
});
