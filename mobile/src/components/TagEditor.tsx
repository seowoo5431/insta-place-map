import {  useState, useMemo } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { PressableScale } from './PressableScale';
import { opacity, radius, spacing, touchSize, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { MAX_TAGS, normalizeTag, suggestTags } from '../utils/tags';
import { AppText as Text } from './AppText';

export interface TagEditorProps {
  /** 원탭 추천 태그(서버 `GET /api/meta`의 `tags`). */
  vocabulary: string[];
  selected: string[];
  onChange: (tags: string[]) => void;
  /** 서버에 바로 저장하는 화면(상세)은 입력할 때마다가 아니라 저장 버튼을 쓴다. */
  hint?: string;
  max?: number;
}

/**
 * 자유 태그 편집기(Central Save).
 *
 * 고른 태그는 ×로 바로 빼고, 입력창에 `웨이팅주의`처럼 사전에 없는 말을 넣어 추가한다.
 * 추천 태그는 한 번에 눌러 넣는다(최대 8개).
 */
export function TagEditor({ vocabulary, selected, onChange, hint, max = MAX_TAGS }: TagEditorProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [draft, setDraft] = useState('');
  const full = selected.length >= max;
  const suggestions = suggestTags(vocabulary, selected, 12);

  const add = () => {
    const tag = normalizeTag(draft);
    if (!tag || full || selected.includes(tag)) {
      setDraft('');
      return;
    }
    onChange([...selected, tag]);
    setDraft('');
  };

  const toggle = (tag: string) => {
    if (selected.includes(tag)) onChange(selected.filter((item) => item !== tag));
    else if (!full) onChange([...selected, tag]);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.selectedRow}>
        {selected.map((tag) => (
          <PressableScale
            key={tag}
            accessibilityRole="button"
            accessibilityLabel={`${tag} 태그 빼기`}
            onPress={() => toggle(tag)}
            hitSlop={{ top: 8, bottom: 8 }}
            style={styles.chipOn}
          >
            <Text kind="tight" style={styles.chipOnText}>{tag}</Text>
            <Ionicons name="close" size={16} color={colors.accent} />
          </PressableScale>
        ))}
        {selected.length === 0 ? <Text kind="tight" style={styles.emptyText}>아직 고른 태그가 없어요</Text> : null}
      </View>

      <View style={styles.inputRow}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          placeholder={full ? `태그는 ${max}개까지예요` : '태그 추가'}
          placeholderTextColor={colors.inkFaint}
          style={styles.input}
          maxLength={12}
          autoCorrect={false}
          returnKeyType="done"
          accessibilityLabel="태그 직접 입력"
          editable={!full}
        />
        <PressableScale hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel="입력한 태그 넣기"
          onPress={add}
          disabled={full || normalizeTag(draft) === null}
          style={[styles.addButton, full || normalizeTag(draft) === null ? styles.addButtonOff : null]}
        >
          <Ionicons name="add" size={20} color={colors.onPrimary} />
        </PressableScale>
      </View>

      {hint ? <Text kind="tight" style={styles.hint}>{hint}</Text> : null}

      {suggestions.length > 0 ? (
        <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestRow}>
          {suggestions.map((tag) => (
            <PressableScale
              key={tag}
              accessibilityRole="button"
              accessibilityState={{ disabled: full }}
              onPress={() => toggle(tag)}
              disabled={full}
              hitSlop={{ top: 8, bottom: 8 }}
              style={[styles.chip, full ? styles.chipOff : null]}
            >
              <Text kind="tight" style={styles.chipText}>+ {tag}</Text>
            </PressableScale>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { gap: spacing.sm },
  selectedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  emptyText: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  chipOn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.peanutSoft,
  },
  chipOnText: { ...typography.small, color: colors.accent, fontFamily: fontFamily.bold },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 13,
  },
  addButton: {
    width: 40,
    height: 40,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonOff: { opacity: opacity.disabled },
  hint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  suggestRow: { gap: 8, paddingRight: spacing.md },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    minHeight: touchSize - 8,
    justifyContent: 'center',
  },
  chipOff: { opacity: opacity.disabled },
  chipText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
});
