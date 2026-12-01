import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { colors, radius, spacing, typography } from '../theme';
import { MAX_TAGS } from '../utils/shareInput';

export interface TagPickerProps {
  vocabulary: string[];
  selected: string[];
  onToggle: (tag: string) => void;
  max?: number;
}

export function TagPicker({ vocabulary, selected, onToggle, max = MAX_TAGS }: TagPickerProps) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {vocabulary.map((tag) => {
        const on = selected.includes(tag);
        const blocked = !on && selected.length >= max;
        return (
          <Pressable
            key={tag}
            accessibilityRole="button"
            accessibilityState={{ selected: on, disabled: blocked }}
            onPress={() => onToggle(tag)}
            style={[styles.chip, on ? styles.chipOn : null, blocked ? styles.chipBlocked : null]}
          >
            <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>{tag}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 6, paddingVertical: 2, paddingRight: spacing.lg },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.peanutSoft, borderColor: colors.peanut },
  chipBlocked: { opacity: 0.4 },
  chipText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  chipTextOn: { color: colors.peanutDeep, fontWeight: '700' },
});
