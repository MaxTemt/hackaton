import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { colors, radius, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { Card, ScreenHeader } from '../components/ui';
import { CLIENT } from '../mock/data';

export default function ProfileScreen() {
  const nav = useNavigation<any>();
  const { simulateError, setSimulateError, resetChat, client } = useApp();
  const org = client ?? CLIENT;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Профиль" />
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: 30, gap: 14 }}>
        <Card style={s.user}>
          <View style={s.avatar}>
            <Text style={{ color: colors.primaryDark, fontWeight: '800', fontSize: 16 }}>{CLIENT.initials}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>Алексей Васин</Text>
            <Text style={type.small}>ИП · владелец с правом подписи</Text>
          </View>
        </Card>

        <Card style={{ paddingVertical: 6 }}>
          <Info label="Организация" value={org.name} />
          <Info label="УНП" value={org.unp} />
          <Info label="ID клиента" value={String(org.id)} last />
        </Card>

        <Card style={{ paddingVertical: 4 }}>
          <Item icon="notifications-outline" label="Уведомления" onPress={() => Alert.alert('Уведомления', 'Настройки уведомлений появятся позже.')} />
          <Item icon="shield-checkmark-outline" label="Безопасность" onPress={() => Alert.alert('Безопасность', 'Каждый платёж подтверждается в чате. Реквизиты в интерфейсе маскируются.')} />
          <Item icon="list-outline" label="Журнал действий" onPress={() => nav.navigate('ActionLog')} />
          <Item icon="information-circle-outline" label="О приложении" last onPress={() => Alert.alert('ПУЛЬС Бизнес', 'Прототип для хакатона. Данные синтетические, реальные переводы не выполняются.')} />
        </Card>

        <Text style={s.group}>Режим демо</Text>
        <Card>
          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>Имитировать ошибку банка</Text>
              <Text style={type.small}>Помощник получит 500/502 и объяснит, что не вышло</Text>
            </View>
            <Switch value={simulateError} onValueChange={setSimulateError} trackColor={{ true: colors.primary, false: colors.border }} />
          </View>
          <Pressable onPress={resetChat} style={{ marginTop: 14 }}>
            <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 14 }}>Очистить чат</Text>
          </Pressable>
        </Card>
      </ScrollView>
    </View>
  );
}

function Info({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[{ paddingVertical: 12 }, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <Text style={type.label}>{label}</Text>
      <Text style={{ fontSize: 15, color: colors.text, marginTop: 2 }}>{value}</Text>
    </View>
  );
}

function Item({ icon, label, onPress, last }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; last?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[s.item, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <Ionicons name={icon} size={20} color={colors.primary} />
      <Text style={{ flex: 1, fontSize: 15, color: colors.text }}>{label}</Text>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  user: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.mintStrong, alignItems: 'center', justifyContent: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  group: { fontSize: 13, fontWeight: '700', color: colors.muted, marginTop: 6, marginLeft: 4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
