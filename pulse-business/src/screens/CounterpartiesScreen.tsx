import React, { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { colors, radius, shadow, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { IconBadge, ScreenHeader } from '../components/ui';
import { maskIban } from '../utils/format';

export default function CounterpartiesScreen() {
  const nav = useNavigation<any>();
  const { counterparties } = useApp();
  const [q, setQ] = useState('');
  const list = counterparties.filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()) || c.unp.includes(q.trim()));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Контрагенты" back />
      <View style={{ paddingHorizontal: space.lg }}>
        <View style={s.search}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput style={{ flex: 1, fontSize: 15, color: colors.text }} value={q} onChangeText={setQ} placeholder="Название или УНП" placeholderTextColor={colors.muted} />
        </View>
      </View>
      <FlatList
        data={list}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: space.lg, gap: 10 }}
        ListEmptyComponent={<Text style={[type.small, { textAlign: 'center', marginTop: 40 }]}>Контрагент не найден. Проверьте написание или УНП.</Text>}
        renderItem={({ item: c }) => (
          <Pressable
            onPress={() => nav.navigate('Tabs', { screen: 'Assistant', params: { ask: `Найди последний платёж ${c.name}`, nonce: Date.now() } })}
            style={s.card}
          >
            <IconBadge name="business" />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>{c.name}</Text>
              <Text style={type.small}>УНП {c.unp} · {maskIban(c.account)}</Text>
            </View>
            <Ionicons name="sparkles" size={18} color={colors.primary} />
          </Pressable>
        )}
      />
    </View>
  );
}

const s = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#E9F3EF', borderRadius: radius.pill, paddingHorizontal: 14, height: 44 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: radius.lg, padding: 14, ...shadow },
});
