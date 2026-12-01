import React, { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import { colors } from '../../theme';

export function TypingDots() {
  const vals = useRef([0, 1, 2].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    const loops = vals.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 160),
          Animated.timing(v, { toValue: 1, duration: 350, useNativeDriver: true }),
          Animated.timing(v, { toValue: 0.3, duration: 350, useNativeDriver: true }),
          Animated.delay((2 - i) * 160),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [vals]);
  return (
    <View style={{ flexDirection: 'row', gap: 5, backgroundColor: colors.white, alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.border }}>
      {vals.map((v, i) => (
        <Animated.View key={i} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primary, opacity: v }} />
      ))}
    </View>
  );
}
