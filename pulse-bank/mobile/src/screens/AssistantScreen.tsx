import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, space } from '../theme';
import { useApp } from '../store/AppStore';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { ChatAction, ChatMessage, Trace } from '../types';
import { TabParamList } from '../navigation/types';
import { PaymentCard } from '../components/chat/PaymentCard';
import { ExplainCard, ForecastCard, OperationCard } from '../components/chat/Cards';
import { Notice } from '../components/chat/Notice';
import { TypingDots } from '../components/chat/TypingDots';

const TAB_TARGETS = ['Home', 'Payments', 'Documents'];

function traceOf(m: ChatMessage): Trace | undefined {
  if (m.role !== 'assistant') return undefined;
  return m.trace;
}

export default function AssistantScreen() {
  const { messages, typing, sendMessage, resetChat } = useApp();
  const nav = useNavigation<any>();
  const route = useRoute<RouteProp<TabParamList, 'Assistant'>>();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const voice = useVoiceRecorder();

  // Переход с других экранов: «Повторить платёж» и т.п. сразу отправляют запрос в чат
  useEffect(() => {
    const ask = route.params?.ask;
    if (ask) {
      sendMessage(ask);
      nav.setParams({ ask: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.nonce]);

  const onAction = useCallback(
    (a: ChatAction, m: ChatMessage) => {
      if (a.kind === 'send') sendMessage(a.text);
      else if (a.kind === 'focus') inputRef.current?.focus();
      else if (a.kind === 'sources') {
        const trace = traceOf(m);
        if (trace) nav.navigate('Sources', { trace });
      } else if (TAB_TARGETS.includes(a.to)) nav.navigate('Tabs', { screen: a.to });
      else nav.navigate(a.to, a.params);
    },
    [nav, sendMessage],
  );

  const send = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    sendMessage(t);
  };

  const startVoice = async () => {
    try {
      const r = await voice.start();
      if (r === 'denied') Alert.alert('Нет доступа к микрофону', 'Разрешите доступ к микрофону в настройках телефона.');
    } catch {
      Alert.alert('Не удалось начать запись', 'Попробуйте ещё раз.');
    }
  };

  const stopVoice = async () => {
    try {
      const t = await voice.stopAndTranscribe();
      if (t) setText((prev) => (prev ? `${prev} ${t}` : t));
      else Alert.alert('Не расслышал', 'Попробуйте сказать ещё раз или напишите текстом.');
    } catch (e) {
      const msg = e instanceof Error && e.message && e.message !== 'NO_AUDIO' ? e.message : 'Сервер распознавания недоступен.';
      Alert.alert('Не удалось распознать речь', `${msg} Напишите запрос текстом.`);
    }
  };

  const menu = () =>
    Alert.alert('Помощник', undefined, [
      { text: 'Журнал действий', onPress: () => nav.navigate('ActionLog') },
      { text: 'Очистить чат', style: 'destructive', onPress: resetChat },
      { text: 'Закрыть', style: 'cancel' },
    ]);

  const mm = (ms: number) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[s.header, { paddingTop: insets.top + 8 }]}>
        <LinearGradient colors={['#2FD6A0', '#0C6A50']} style={s.avatar}>
          <Ionicons name="sparkles" size={20} color="#fff" />
        </LinearGradient>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>AI-помощник</Text>
          <Text style={s.sub}>На связи · Помогает с финансами</Text>
        </View>
        <Pressable onPress={menu} hitSlop={10}>
          <Ionicons name="ellipsis-vertical" size={20} color={colors.textSoft} />
        </Pressable>
      </View>

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: space.lg, gap: 10 }}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => <MessageItem m={item} onAction={onAction} />}
        ListFooterComponent={typing ? <TypingDots /> : undefined}
      />

      <View style={[s.inputWrap, { paddingBottom: 10 }]}>
        {voice.status === 'recording' ? (
          <View style={s.inputRow}>
            <View style={s.recBox}>
              <View style={s.recDot} />
              <Text style={s.recText}>Говорите… {mm(voice.durationMs)}</Text>
            </View>
            <Pressable onPress={voice.cancel} style={[s.circleBtn, { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border }]}>
              <Ionicons name="close" size={22} color={colors.textSoft} />
            </Pressable>
            <Pressable onPress={stopVoice} style={[s.circleBtn, { backgroundColor: colors.danger }]}>
              <Ionicons name="stop" size={20} color="#fff" />
            </Pressable>
          </View>
        ) : voice.status === 'processing' ? (
          <View style={s.inputRow}>
            <View style={s.recBox}>
              <ActivityIndicator color={colors.primary} />
              <Text style={s.recText}>Распознаю речь…</Text>
            </View>
          </View>
        ) : (
          <View style={s.inputRow}>
            <TextInput
              ref={inputRef}
              style={s.input}
              value={text}
              onChangeText={setText}
              placeholder="Написать сообщение…"
              placeholderTextColor={colors.muted}
              multiline
            />
            {text.trim() ? (
              <Pressable onPress={send} disabled={typing} style={[s.circleBtn, { backgroundColor: colors.primary, opacity: typing ? 0.5 : 1 }]}>
                <Ionicons name="send" size={18} color="#fff" />
              </Pressable>
            ) : (
              <Pressable onPress={startVoice} style={[s.circleBtn, { backgroundColor: colors.primary }]}>
                <Ionicons name="mic" size={22} color="#fff" />
              </Pressable>
            )}
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

function MessageItem({ m, onAction }: { m: ChatMessage; onAction: (a: ChatAction, m: ChatMessage) => void }) {
  if (m.role === 'user') {
    return (
      <View style={[s.bubble, s.user]}>
        <Text style={s.userText}>{m.text}</Text>
      </View>
    );
  }

  let body: React.ReactNode = null;
  let actions: ChatAction[] | undefined;

  switch (m.kind) {
    case 'text':
      body = (
        <View style={[s.bubble, s.bot]}>
          <Text style={s.botText}>{m.text}</Text>
        </View>
      );
      actions = m.actions;
      break;
    case 'operation':
      body = (
        <>
          <View style={[s.bubble, s.bot]}>
            <Text style={s.botText}>{m.text}</Text>
          </View>
          <OperationCard doc={m.document} />
        </>
      );
      actions = m.actions;
      break;
    case 'payment':
      body = <PaymentCard draftId={m.draftId} text={m.text} />;
      break;
    case 'forecast':
      body = <ForecastCard forecast={m.forecast} text={m.text} />;
      actions = m.actions;
      break;
    case 'explain':
      body = <ExplainCard trace={m.trace} />;
      actions = m.actions;
      break;
    case 'notice':
      body = <Notice level={m.level} title={m.title} lines={m.lines} />;
      actions = m.actions;
      break;
  }

  const visible = (actions ?? []).filter((a) => a.kind !== 'sources' || traceOf(m));
  return (
    <View style={{ gap: 8, maxWidth: '94%', alignSelf: 'flex-start', width: m.kind === 'text' ? undefined : '94%' }}>
      {body}
      {visible.length > 0 && (
        <View style={s.chips}>
          {visible.map((a) => (
            <Pressable key={a.label} onPress={() => onAction(a, m)} style={({ pressed }) => [s.chip, pressed && { backgroundColor: colors.mint }]}>
              <Text style={s.chipText}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: space.lg, paddingBottom: 12, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.border },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '800', color: colors.text },
  sub: { fontSize: 12, color: colors.success, marginTop: 1 },
  bubble: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: 18, maxWidth: '88%' },
  user: { alignSelf: 'flex-end', backgroundColor: colors.mintStrong, borderBottomRightRadius: 6 },
  bot: { alignSelf: 'flex-start', backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 6, maxWidth: '100%' },
  userText: { fontSize: 15, lineHeight: 21, color: colors.primaryDeep },
  botText: { fontSize: 15, lineHeight: 21, color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.mintStrong },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  inputWrap: { paddingHorizontal: space.md, paddingTop: 8, backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.border },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, maxHeight: 110, minHeight: 44, backgroundColor: colors.bg, borderRadius: 22, paddingHorizontal: 16, paddingTop: Platform.OS === 'ios' ? 12 : 10, paddingBottom: Platform.OS === 'ios' ? 12 : 10, fontSize: 15, color: colors.text },
  circleBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  recBox: { flex: 1, height: 44, borderRadius: 22, backgroundColor: colors.dangerBg, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  recText: { fontSize: 15, color: colors.text, fontWeight: '600' },
});
