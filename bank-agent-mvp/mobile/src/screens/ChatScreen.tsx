import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { api } from '../api/client';
import type { AgentReply, ClientSummary, PaymentCard, SessionState } from '../api/types';
import { MessageBubble, type ChatItem } from '../components/MessageBubble';
import { QuickReplies } from '../components/QuickReplies';
import { VoiceButton } from '../components/VoiceButton';
import { EVENTS_POLL_MS } from '../config';
import { colors } from '../theme';

let seq = 0;
const nid = () => `m${++seq}`;

export function ChatScreen({ client, onExit }: { client: ClientSummary; onExit: () => void }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<SessionState>('IDLE');
  const [activeDraftId, setActiveDraftId] = useState<number | null>(null);
  const [quick, setQuick] = useState<string[]>([]);
  const eventsCursor = useRef(0);
  const list = useRef<FlatList<ChatItem>>(null);

  const push = (it: ChatItem) => setItems((xs) => [...xs, it]);

  const applyReply = useCallback((r: AgentReply) => {
    r.notices?.forEach((n) => push({ id: nid(), role: 'system', text: n.text }));
    push({ id: nid(), role: 'agent', reply: r });
    setState(r.state);
    setQuick(r.quickReplies ?? []);
    const card = r.card as PaymentCard | null;
    setActiveDraftId(r.state === 'AWAITING_CONFIRMATION' && card?.type === 'payment_confirmation' ? card.draftId : null);
  }, []);

  // старт сессии
  useEffect(() => {
    api.createSession(client.id)
      .then((s) => { setSessionId(s.sessionId); applyReply(s.reply); })
      .catch((e: Error) => push({ id: nid(), role: 'system', text: e.message }));
  }, [client.id, applyReply]);

  // пока ждём подтверждения — опрашиваем события (таймаут фиксирует сервер)
  useEffect(() => {
    if (!sessionId || state !== 'AWAITING_CONFIRMATION') return;
    const t = setInterval(async () => {
      try {
        const ev = await api.events(sessionId, eventsCursor.current);
        eventsCursor.current = ev.next;
        if (ev.events.length) {
          ev.events.forEach((n) => push({ id: nid(), role: 'system', text: n.text }));
          setState('IDLE');
          setActiveDraftId(null);
          setQuick([]);
        }
      } catch { /* сеть — попробуем позже */ }
    }, EVENTS_POLL_MS);
    return () => clearInterval(t);
  }, [sessionId, state]);

  const run = async (fn: () => Promise<AgentReply>) => {
    setBusy(true);
    try {
      const r = await fn();
      applyReply(r);
    } catch (e) {
      push({ id: nid(), role: 'system', text: (e as Error).message });
    } finally {
      setBusy(false);
      setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  const send = (text: string) => {
    const t = text.trim();
    if (!t || !sessionId || busy) return;
    setInput('');
    push({ id: nid(), role: 'user', text: t });
    run(() => api.send(sessionId, t));
  };

  const onConfirm = (card: PaymentCard, answer: 'да' | 'нет') => {
    if (!sessionId) return;
    push({ id: nid(), role: 'user', text: answer === 'да' ? 'Да, отправить' : 'Нет' });
    run(() => api.confirm(sessionId, card.draftId, card.requisitesHash, answer));
  };

  const onVoice = (uri: string) => {
    if (!sessionId) return;
    setBusy(true);
    api.voice(sessionId, uri)
      .then((r) => {
        if (r.transcript?.text) push({ id: nid(), role: 'user', text: r.transcript.text, voice: true });
        applyReply(r);
      })
      .catch((e: Error) => push({ id: nid(), role: 'system', text: e.message }))
      .finally(() => setBusy(false));
  };

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <Pressable onPress={onExit}><Text style={styles.back}>‹ Клиенты</Text></Pressable>
        <Text style={styles.title} numberOfLines={1}>{client.name}</Text>
        <StateBadge state={state} />
      </View>
      <FlatList
        ref={list}
        data={items}
        keyExtractor={(i) => i.id}
        contentContainerStyle={{ padding: 12 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        renderItem={({ item }) => (
          <MessageBubble item={item} activeDraftId={activeDraftId} busy={busy} onConfirm={onConfirm} />
        )}
      />
      {busy && <ActivityIndicator style={{ marginBottom: 4 }} />}
      <QuickReplies items={quick} onPick={send} disabled={busy} />
      <View style={styles.inputRow}>
        <VoiceButton disabled={busy || !sessionId} onRecorded={onVoice} />
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder={state === 'AWAITING_CONFIRMATION' ? 'Ответьте «да» или «нет»' : 'Например: Найди последний платёж ООО Гамма'}
          onSubmitEditing={() => send(input)}
          returnKeyType="send"
          editable={!busy}
        />
        <Pressable onPress={() => send(input)} disabled={busy || !input.trim()} style={[styles.send, (!input.trim() || busy) && { opacity: 0.4 }]}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>➤</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function StateBadge({ state }: { state: SessionState }) {
  if (state === 'IDLE') return <View style={{ width: 70 }} />;
  const txt = state === 'AWAITING_CONFIRMATION' ? 'Ждёт «да»' : 'Уточнение';
  return <Text style={[styles.badge, state === 'AWAITING_CONFIRMATION' && { backgroundColor: colors.warnBg, color: colors.warn }]}>{txt}</Text>;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: '#fff' },
  back: { color: colors.info, fontSize: 15 },
  title: { flex: 1, fontWeight: '700', fontSize: 16, color: colors.text, textAlign: 'center' },
  badge: { fontSize: 11, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: '#EAF2FD', color: colors.info, overflow: 'hidden' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.border },
  input: { flex: 1, minHeight: 44, borderRadius: 22, paddingHorizontal: 14, backgroundColor: colors.bg, fontSize: 15 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
});
