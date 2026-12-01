import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AgentReply, PaymentCard } from '../api/types';
import { colors } from '../theme';
import { ConfirmationCard } from './ConfirmationCard';
import { ResultCard } from './ResultCard';

export type ChatItem =
  | { id: string; role: 'user'; text: string; voice?: boolean }
  | { id: string; role: 'agent'; reply: AgentReply }
  | { id: string; role: 'system'; text: string };

type Props = {
  item: ChatItem;
  activeDraftId: number | null;
  busy: boolean;
  onConfirm: (card: PaymentCard, answer: 'да' | 'нет') => void;
};

export function MessageBubble({ item, activeDraftId, busy, onConfirm }: Props) {
  if (item.role === 'user') {
    return (
      <View style={[styles.bubble, styles.user]}>
        <Text style={styles.userText}>{item.voice ? '🎤 ' : ''}{item.text}</Text>
      </View>
    );
  }
  if (item.role === 'system') {
    return <Text style={styles.system}>{item.text}</Text>;
  }
  const r = item.reply;
  const card = r.card;
  const isPayment = card && (card.type === 'payment_confirmation' || card.type === 'payment_result');
  const tone = r.kind === 'error' || r.kind === 'validation_error' ? styles.error : undefined;
  return (
    <View style={styles.agentWrap}>
      <View style={[styles.bubble, styles.agent, tone]}>
        <Text style={styles.agentText}>{r.text}</Text>
        <Sources reply={r} />
      </View>
      {card && isPayment && (
        <ConfirmationCard
          card={card as PaymentCard}
          active={activeDraftId === (card as PaymentCard).draftId && card.type === 'payment_confirmation'}
          busy={busy}
          onAnswer={(a) => onConfirm(card as PaymentCard, a)}
        />
      )}
      {card && !isPayment && <ResultCard card={card} />}
    </View>
  );
}

/** Раскрывающийся блок «Источники и допущения» — прозрачность ответа (FR-7). */
function Sources({ reply }: { reply: AgentReply }) {
  const [open, setOpen] = useState(false);
  const n = reply.sources.length + reply.assumptions.length + reply.gaps.length;
  if (!n || reply.kind === 'explanation') return null;
  return (
    <View style={{ marginTop: 6 }}>
      <Pressable onPress={() => setOpen(!open)}>
        <Text style={styles.link}>{open ? 'Скрыть' : 'Источники и допущения'} ({n})</Text>
      </Pressable>
      {open && (
        <View style={{ gap: 2, marginTop: 4 }}>
          {reply.sources.map((s) => (
            <Text key={s.requestId} style={styles.small}>{s.ok ? '✓' : '✗'} {s.endpoint} → {s.httpStatus ?? 'нет ответа'} · {s.result}</Text>
          ))}
          {reply.assumptions.map((a) => <Text key={a} style={styles.small}>Допущение: {a}</Text>)}
          {reply.gaps.map((g) => <Text key={g.text} style={styles.small}>Нет данных: {g.text}</Text>)}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9, maxWidth: '88%' },
  user: { alignSelf: 'flex-end', backgroundColor: colors.user, marginVertical: 4 },
  userText: { color: colors.userText, fontSize: 15 },
  agentWrap: { alignSelf: 'stretch', marginVertical: 4 },
  agent: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, maxWidth: '96%' },
  error: { backgroundColor: colors.dangerBg, borderColor: '#F5C2C2' },
  agentText: { color: colors.text, fontSize: 15, lineHeight: 21 },
  system: { alignSelf: 'center', color: colors.muted, fontSize: 12, marginVertical: 6, textAlign: 'center' },
  link: { color: colors.info, fontSize: 12 },
  small: { color: colors.muted, fontSize: 11 },
});
