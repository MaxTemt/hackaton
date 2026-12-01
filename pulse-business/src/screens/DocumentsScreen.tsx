import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { colors, radius, shadow, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { IconBadge, ScreenHeader, StatusChip } from '../components/ui';
import { formatDate, formatMoney, parseDate } from '../utils/format';

const FILTERS = ['Все', 'Черновики', 'На подпись'] as const;

export default function DocumentsScreen() {
  const nav = useNavigation<any>();
  const { documents } = useApp();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('Все');
  const [q, setQ] = useState('');

  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return documents
      .filter((d) => (filter === 'Все' ? true : filter === 'Черновики' ? d.status === 'DRAFT' : d.status === 'READY' || d.status === 'SECOND_SIGN'))
      .filter((d) => !n || d.counterparty.toLowerCase().includes(n) || d.purpose.toLowerCase().includes(n) || String(d.id).includes(n))
      .sort((a, b) => parseDate(b.docDate).getTime() - parseDate(a.docDate).getTime() || b.id - a.id);
  }, [documents, filter, q]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Документы" />
      <View style={{ paddingHorizontal: space.lg }}>
        <View style={s.filters}>
          {FILTERS.map((f) => (
            <Pressable key={f} onPress={() => setFilter(f)} style={[s.filter, filter === f && s.filterOn]}>
              <Text style={[s.filterText, filter === f && { color: '#fff' }]}>{f}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.search}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Поиск по документам…" placeholderTextColor={colors.muted} />
        </View>
      </View>
      <FlatList
        data={list}
        keyExtractor={(d) => String(d.id)}
        contentContainerStyle={{ padding: space.lg, gap: 10, paddingBottom: 30 }}
        ListEmptyComponent={<Text style={[type.small, { textAlign: 'center', marginTop: 40 }]}>Документов не найдено. Измените фильтр или запрос.</Text>}
        renderItem={({ item: d }) => (
          <Pressable onPress={() => nav.navigate('DocumentDetail', { id: d.id })} style={s.card}>
            <IconBadge name="document-text" />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>{d.counterparty}</Text>
              <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>{formatMoney(d.amount)}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={type.small}>{formatDate(parseDate(d.docDate))}</Text>
                <StatusChip status={d.status} compact />
              </View>
            </View>
            <Ionicons name={d.isFavorite ? 'star' : 'star-outline'} size={18} color={d.isFavorite ? colors.accent : colors.muted} />
          </Pressable>
        )}
      />
    </View>
  );
}

const s = StyleSheet.create({
  filters: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  filter: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: radius.pill, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border },
  filterOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { fontSize: 14, fontWeight: '600', color: colors.textSoft },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#E9F3EF', borderRadius: radius.pill, paddingHorizontal: 14, height: 44 },
  searchInput: { flex: 1, fontSize: 15, color: colors.text },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: radius.lg, padding: 14, ...shadow },
});
