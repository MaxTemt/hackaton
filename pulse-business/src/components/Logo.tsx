import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors } from '../theme';

export function PulseMark({ size = 34, color = colors.accent }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size * 0.62} viewBox="0 0 64 40">
      <Path
        d="M2 22 H16 L22 8 L30 34 L37 14 L42 22 H62"
        stroke={color}
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Svg>
  );
}

export function Logo() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <PulseMark />
      <View>
        <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text, lineHeight: 16 }}>ПУЛЬС</Text>
        <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text, lineHeight: 16 }}>Бизнес</Text>
      </View>
    </View>
  );
}
