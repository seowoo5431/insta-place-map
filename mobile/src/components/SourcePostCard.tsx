import {  useCallback, useState, useMemo } from 'react';
import { Linking, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { PressableScale } from './PressableScale';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { openSourcePost, sourcePostTarget } from '../utils/sourceLinks';
import { AppText as Text } from './AppText';

/**
 * 저장한 장소의 **원본 게시물** 카드.
 *
 * 출처 플랫폼 이름과 주소 미리보기를 보여 주고, 누르면 `openSourcePost` 로
 * 해당 앱(설치돼 있으면)이나 브라우저에서 게시물을 연다. 열지 못하면 카드 안에
 * 안내 문구를 남기고 앱은 계속 쓸 수 있다.
 *
 * - `tone="mist"`(기본): 흰 바탕 위에 놓는다(상세·목록).
 * - `tone="white"`: 회색·색 바탕 카드 안에 놓는다(확인 화면, 저장 완료 카드).
 * - `compact`: 카드 안쪽 한 줄. 글자를 한 단계 줄인다.
 *
 * 원본 주소가 없거나 안전하지 않으면 아무것도 그리지 않는다.
 */
export interface SourcePostCardProps {
  url: string | null | undefined;
  platform: string | null | undefined;
  tone?: 'mist' | 'white';
  compact?: boolean;
  /** 실패 안내를 화면 상위(토스트 등)에서 보여 줄 때. 없으면 카드 안에 표시한다. */
  onOpenFailed?: (message: string) => void;
  style?: StyleProp<ViewStyle>;
}

export function SourcePostCard({
  url,
  platform,
  tone = 'mist',
  compact = false,
  onOpenFailed,
  style,
}: SourcePostCardProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [error, setError] = useState<string | null>(null);
  const target = sourcePostTarget(url, platform);

  const open = useCallback(async () => {
    if (!target) return;
    setError(null);
    const result = await openSourcePost(target.url, { openURL: (value) => Linking.openURL(value) });
    if (!result.ok) {
      if (onOpenFailed) onOpenFailed(result.message);
      else setError(result.message);
    }
  }, [onOpenFailed, target]);

  // 원본 주소가 없거나 `javascript:` 같은 값이면 카드 자체를 숨긴다.
  if (!target) return null;

  return (
    <View style={style}>
      <PressableScale
        accessibilityRole="link"
        accessibilityLabel={`${target.label} (${target.domain ?? target.preview})`}
        accessibilityHint="원본 게시물을 앱이나 브라우저에서 열어요"
        onPress={() => void open()}
        style={[
          styles.row,
          compact ? styles.rowCompact : null,
          tone === 'white' ? styles.onWhite : styles.onMist,
        ]}
      >
        <View style={[styles.iconMark, compact ? styles.iconMarkCompact : null]}>
          <Ionicons
            name={target.icon as keyof typeof Ionicons.glyphMap}
            size={compact ? 16 : 19}
            color={colors.accent}
          />
        </View>
        <View style={styles.texts}>
          <Text kind="tight" style={[styles.label, compact ? styles.labelCompact : null]} numberOfLines={1}>
            {target.label}
          </Text>
          <Text style={styles.preview} numberOfLines={1}>
            {target.preview}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
      </PressableScale>
      {error ? <Text kind="tight" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
  },
  rowCompact: { paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, gap: spacing.sm },
  onMist: { backgroundColor: colors.card },
  onWhite: { backgroundColor: colors.surface },
  iconMark: {
    width: 36,
    height: 36,
    borderRadius: 12, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  iconMarkCompact: { width: 28, height: 28, borderRadius: 8, borderCurve: 'continuous' },
  texts: { flex: 1, gap: 1 },
  label: { ...typography.heading, color: colors.ink },
  labelCompact: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  preview: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  error: { ...typography.caption, color: colors.danger, fontFamily: fontFamily.regular, marginTop: 8 },
});
