import React, { useMemo } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, shadow, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { Logo } from '../components/Logo';
import { Card, IconBadge, SectionTitle } from '../components/ui';
import { computeForecast } from '../domain/forecast';
import { formatDate, formatMoney, greeting, parseDate } from '../utils/format';
import { CLIENT } from '../mock/data';

export default function HomeScreen() {
  const nav = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { accounts, documents, hideBalance, setHideBalance, now } = useApp();
  const total = accounts.reduce((s, a) => s + a.balance, 0);
  const forecast = useMemo(() => computeForecast(documents, accounts, now), [documents, accounts, now]);
  const recent = useMemo(
    () =>
      documents
        .filter((d) => d.status === 'EXECUTED' || d.status === 'ACCEPTED')
        .sort((a, b) => parseDate(b.execDate ?? b.docDate).getTime() - parseDate(a.execDate ?? a.docDate).getTime())
        .slice(0, 4),
    [documents],
  );

  const goTab = (screen: string) => nav.navigate('Tabs', { screen });
  const ask = (text: string) => nav.navigate('Tabs', { screen: 'Assistant', params: { ask: text, nonce: Date.now() } });

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingTop: insets.top + 10, paddingHorizontal: space.lg, paddingBottom: 30 }}>
      <View style={s.top}>
        <Logo />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={s.org}>
            <Text style={s.orgText}>ИП Васин</Text>
            <Ionicons name="chevron-down" size={14} color={colors.textSoft} />
          </View>
          <Pressable style={s.bell} onPress={() => Alert.alert('Уведомления', 'Новых уведомлений нет.')}>
            <Ionicons name="notifications-outline" size={20} color={colors.text} />
            <View style={s.bellDot} />
          </Pressable>
        </View>
      </View>

      <Text style={s.hello}>
        {greeting(now)},{'\n'}
        {CLIENT.firstName} 👋
      </Text>

      <LinearGradient colors={['#0A4F3C', '#0C6A50']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.balance}>
        <View style={s.balanceTop}>
          <Text style={s.balanceLabel}>Общий баланс</Text>
          <Pressable onPress={() => setHideBalance(!hideBalance)} hitSlop={10}>
            <Ionicons name={hideBalance ? 'eye-off-outline' : 'eye-outline'} size={20} color="#CFEFE2" />
          </Pressable>
        </View>
        <Text style={s.balanceValue}>{hideBalance ? '•••••• BYN' : formatMoney(total)}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
          <Text style={{ color: '#CFEFE2', fontSize: 13 }}>+8,4% за месяц</Text>
        </View>
        <Svg width={120} height={44} viewBox="0 0 120 44" style={s.spark}>
          <Path d="M2 38 C 20 36, 28 24, 46 28 S 76 12, 92 16 S 108 6, 118 4" stroke={colors.accent} strokeWidth={3} fill="none" strokeLinecap="round" />
        </Svg>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
          <Pressable style={[s.balBtn, { backgroundColor: '#fff' }]} onPress={() => Alert.alert('Пополнить', 'В прототипе пополнение счёта не реализовано.')}>
            <Text style={[s.balBtnText, { color: colors.primaryDark }]}>Пополнить</Text>
          </Pressable>
          <Pressable style={[s.balBtn, { backgroundColor: colors.accent }]} onPress={() => ask('Создай платёж')}>
            <Text style={[s.balBtnText, { color: colors.primaryDeep }]}>Платёж</Text>
          </Pressable>
        </View>
      </LinearGradient>

      <View style={s.tiles}>
        <Tile icon="card" label="Платежи" onPress={() => goTab('Payments')} />
        <Tile icon="document-text" label="Документы" onPress={() => goTab('Documents')} />
        <Tile icon="people" label="Контрагенты" onPress={() => nav.navigate('Counterparties')} />
      </View>

      <Pressable onPress={() => goTab('Assistant')}>
        <LinearGradient colors={['#DDF6EC', '#C5EFDF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.ai}>
          <LinearGradient colors={['#2FD6A0', '#0C6A50']} style={s.aiIcon}>
            <Ionicons name="sparkles" size={22} color="#fff" />
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>AI-помощник</Text>
            <Text style={{ fontSize: 13, color: colors.textSoft }}>Задайте вопрос или поручите задачу</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.primary} />
        </LinearGradient>
      </Pressable>

      <Pressable onPress={() => nav.navigate('Forecast')} style={{ marginTop: 12 }}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge name="trending-up" />
          <View style={{ flex: 1 }}>
            <Text style={type.small}>Прогноз на {forecast.horizon}</Text>
            <Text style={{ fontSize: 18, fontWeight: '800', color: forecast.enough ? colors.text : colors.danger }}>
              {hideBalance ? '••••••' : formatMoney(forecast.remaining)}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Card>
      </Pressable>

      <SectionTitle action="Все" onAction={() => goTab('Documents')}>
        Последние операции
      </SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {recent.map((d, i) => (
          <Pressable key={d.id} onPress={() => nav.navigate('DocumentDetail', { id: d.id })} style={[s.op, i < recent.length - 1 && s.opLine]}>
            <IconBadge name="swap-horizontal" size={36} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>{d.counterparty}</Text>
              <Text style={type.small}>{formatDate(parseDate(d.execDate ?? d.docDate))}</Text>
            </View>
            <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>−{formatMoney(d.amount, false)}</Text>
          </Pressable>
        ))}
      </Card>
    </ScrollView>
  );
}

function Tile({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.tile, pressed && { opacity: 0.8 }]}>
      <Ionicons name={icon} size={24} color={colors.primary} />
      <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textSoft, marginTop: 6 }}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  org: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill },
  orgText: { fontSize: 13, fontWeight: '600', color: colors.text },
  bell: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  bellDot: { position: 'absolute', top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent, borderWidth: 1.5, borderColor: '#fff' },
  hello: { fontSize: 26, fontWeight: '800', color: colors.text, marginTop: 20, marginBottom: 16, lineHeight: 32 },
  balance: { borderRadius: radius.xl, padding: 20, overflow: 'hidden', ...shadow },
  balanceTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  balanceLabel: { color: '#CFEFE2', fontSize: 14 },
  balanceValue: { color: '#fff', fontSize: 34, fontWeight: '800', marginTop: 6 },
  spark: { position: 'absolute', right: 16, bottom: 74 },
  balBtn: { flex: 1, paddingVertical: 14, borderRadius: radius.pill, alignItems: 'center' },
  balBtnText: { fontSize: 15, fontWeight: '700' },
  tiles: { flexDirection: 'row', gap: 10, marginTop: 14, marginBottom: 14 },
  tile: { flex: 1, backgroundColor: '#fff', borderRadius: radius.lg, paddingVertical: 14, alignItems: 'center', ...shadow },
  ai: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg },
  aiIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  op: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  opLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
});
