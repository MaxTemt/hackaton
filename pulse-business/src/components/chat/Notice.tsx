import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, shadow } from '../../theme';

const LEVEL = {
  success: { icon: 'checkmark' as const, bg: colors.successBg, tint: colors.success },
  warning: { icon: 'search' as const, bg: colors.warnBg, tint: colors.warn },
  error: { icon: 'cloud-offline' as const, bg: colors.dangerBg, tint: colors.danger },
  info: { icon: 'information' as const, bg: colors.infoBg, tint: colors.info },
};

/** Уведомления помощника в чате: платёж отправлен/отменён, пустой результат, ошибки */
export function Notice({
  level,
  title,
  lines,
}: {
  level: keyof typeof LEVEL;
  title: string;
  lines: string[];
}) {
  const l = LEVEL[level];
  return (
    <View style={[s.card, { backgroundColor: level === 'success' ? colors.white : l.bg }]}>
      {level === 'success' ? (
        <LinearGradient colors={['#1FB588', '#0C6A50']} style={s.circle}>
          <Ionicons name="checkmark" size={26} color="#fff" />
        </LinearGradient>
      ) : (
        <View style={[s.circle, { backgroundColor: colors.white }]}>
          <Ionicons name={l.icon} size={22} color={l.tint} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={s.title}>{title}</Text>
        {lines.map((t) => (
          <Text key={t} style={s.line}>
            {t}
          </Text>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, ...shadow },
  circle: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 4 },
  line: { fontSize: 14, lineHeight: 20, color: colors.textSoft },
});
