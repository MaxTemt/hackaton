import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors } from '../theme';

export function QuickReplies({ items, onPick, disabled }: { items: string[]; onPick: (t: string) => void; disabled?: boolean }) {
  if (!items.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {items.map((q) => (
        <Pressable key={q} disabled={disabled} onPress={() => onPick(q)} style={({ pressed }) => [styles.chip, pressed && { opacity: 0.6 }]}>
          <Text style={styles.text}>{q}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  chip: { borderWidth: 1, borderColor: colors.primary, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#fff' },
  text: { color: colors.primary, fontSize: 14 },
});
