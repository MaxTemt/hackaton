import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, shadow, space, type } from '../theme';
import { DocStatus } from '../types';
import { STATUS_META } from '../utils/status';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'bright' | 'outline' | 'soft' | 'light';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}

export function Button({ label, onPress, variant = 'primary', icon, loading, disabled, style, small }: ButtonProps) {
  const v = btn[variant];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        s.btn,
        small && { paddingVertical: 9, paddingHorizontal: 14 },
        v.box,
        (disabled || loading) && { opacity: 0.6 },
        pressed && { opacity: 0.85, transform: [{ scale: 0.985 }] },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={v.text.color as string} size="small" />
      ) : (
        icon && <Ionicons name={icon} size={small ? 16 : 18} color={v.text.color as string} />
      )}
      <Text style={[s.btnText, small && { fontSize: 13 }, v.text]}>{label}</Text>
    </Pressable>
  );
}

const btn: Record<NonNullable<ButtonProps['variant']>, { box: ViewStyle; text: TextStyle }> = {
  primary: { box: { backgroundColor: colors.primary }, text: { color: colors.white } },
  bright: { box: { backgroundColor: colors.accent }, text: { color: colors.primaryDeep } },
  light: { box: { backgroundColor: colors.white }, text: { color: colors.primaryDark } },
  soft: { box: { backgroundColor: colors.mintStrong }, text: { color: colors.primaryDark } },
  outline: { box: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.border }, text: { color: colors.textSoft } },
};

export function StatusChip({ status, compact }: { status: DocStatus; compact?: boolean }) {
  const m = STATUS_META[status];
  return (
    <View style={[s.chip, { backgroundColor: m.bg }, compact && { paddingVertical: 2 }]}>
      <Ionicons name={m.icon} size={12} color={m.color} />
      <Text style={[s.chipText, { color: m.color }]}>{m.name}</Text>
    </View>
  );
}

export function ScreenHeader({
  title,
  back,
  right,
}: {
  title: string;
  back?: boolean;
  right?: React.ReactNode;
}) {
  const nav = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.header, { paddingTop: insets.top + 6 }]}>
      <View style={s.headerSide}>
        {back && (
          <Pressable onPress={() => nav.goBack()} hitSlop={12} style={s.iconBtn}>
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
        )}
      </View>
      <Text style={s.headerTitle} numberOfLines={1}>
        {title}
      </Text>
      <View style={[s.headerSide, { alignItems: 'flex-end' }]}>{right}</View>
    </View>
  );
}

export function Field({ label, value, mono, last }: { label: string; value: string; mono?: boolean; last?: boolean }) {
  return (
    <View style={[s.field, !last && s.fieldLine]}>
      <Text style={type.label}>{label}</Text>
      <Text style={[type.body, { fontSize: 14, marginTop: 2 }, mono && { letterSpacing: 0.2 }]}>{value}</Text>
    </View>
  );
}

export function SectionTitle({ children, action, onAction }: { children: string; action?: string; onAction?: () => void }) {
  return (
    <View style={s.section}>
      <Text style={type.h2}>{children}</Text>
      {action && (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 13 }}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function IconBadge({ name, color = colors.primary, bg = colors.mint, size = 40 }: { name: IconName; color?: string; bg?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={name} size={size * 0.5} color={color} />
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg, ...shadow },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
  },
  btnText: { fontSize: 15, fontWeight: '700' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, alignSelf: 'flex-start' },
  chipText: { fontSize: 11, fontWeight: '600' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: 10, backgroundColor: colors.bg },
  headerSide: { width: 56 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.text },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  field: { paddingVertical: 10 },
  fieldLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  section: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xl, marginBottom: space.md },
});
