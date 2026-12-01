import { Platform, ViewStyle } from 'react-native';

export const colors = {
  bg: '#F2F9F6',
  surface: '#FFFFFF',
  mint: '#E6F6EF',
  mintStrong: '#CDEEE0',
  primary: '#0C6A50',
  primaryDark: '#08503D',
  primaryDeep: '#063D2F',
  accent: '#2FD6A0',
  text: '#0E1D18',
  textSoft: '#4A5F57',
  muted: '#7C8F88',
  border: '#DCEBE5',
  success: '#21A19A',
  successBg: '#E3F6F4',
  info: '#2B7DE9',
  infoBg: '#E8F1FD',
  warn: '#E09A12',
  warnBg: '#FFF4DE',
  danger: '#E5484D',
  dangerBg: '#FDECEC',
  white: '#FFFFFF',
};

export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

export const type = {
  title: { fontSize: 22, fontWeight: '800' as const, color: colors.text },
  h2: { fontSize: 17, fontWeight: '700' as const, color: colors.text },
  body: { fontSize: 15, fontWeight: '400' as const, color: colors.text, lineHeight: 21 },
  small: { fontSize: 13, fontWeight: '400' as const, color: colors.muted },
  label: { fontSize: 12, fontWeight: '500' as const, color: colors.muted },
};

export const shadow: ViewStyle =
  (Platform.select({
    ios: {
      shadowColor: '#0C6A50',
      shadowOpacity: 0.09,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
    },
    android: { elevation: 3 },
    default: {},
  }) as ViewStyle) ?? {};
