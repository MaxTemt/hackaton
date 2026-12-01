import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { colors, space, type } from '../theme';
import { useApp } from '../store/AppStore';
import { Button, Card, Field, ScreenHeader, StatusChip } from '../components/ui';
import { RootStackParamList } from '../navigation/types';
import { formatMoney, maskIban } from '../utils/format';

export default function DocumentDetailScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'DocumentDetail'>>();
  const nav = useNavigation<any>();
  const { documents } = useApp();
  const d = documents.find((x) => x.id === params.id);

  if (!d) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title="Документ" back />
        <Text style={[type.small, { textAlign: 'center', marginTop: 40 }]}>Документ не найден. Проверьте номер.</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={`Документ № ${d.id}`} back />
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: 30 }}>
        <Card>
          <StatusChip status={d.status} />
          <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, marginVertical: 10 }}>{formatMoney(d.amount)}</Text>
          <Field label="Получатель" value={d.counterparty} />
          <Field label="УНП получателя" value={d.unp} />
          <Field label="Счёт получателя" value={maskIban(d.account)} />
          <Field label="Банк · БИК" value={`${d.bankName} · ${d.bic}`} />
          <Field label="Назначение" value={d.purpose} />
          <Field label="Счёт списания" value={maskIban(d.payerAccount)} />
          <Field label="Дата составления" value={d.docDate} />
          {d.execDate && <Field label="Дата исполнения" value={d.execDate} />}
          {d.dueDate && <Field label="Спишется" value={d.dueDate} />}
          <Field label="Номер · очередность" value={`${d.docNumber} · ${d.urgency}`} last />
        </Card>
        {d.status === 'EXECUTED' && (
          <Button
            label="Повторить через помощника"
            icon="sparkles"
            style={{ marginTop: 16 }}
            onPress={() => nav.navigate('Tabs', { screen: 'Assistant', params: { ask: `Повтори последний платёж ${d.counterparty}`, nonce: Date.now() } })}
          />
        )}
      </ScrollView>
    </View>
  );
}
