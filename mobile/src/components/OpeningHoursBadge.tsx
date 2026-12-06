import {  useEffect, useState, useMemo } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { OpeningHours } from '../api/types';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { describeOpeningHours, weekdayRows } from '../utils/openingHours';
import { PressableScale } from './PressableScale';

type HoursApi = Pick<ApiClient, 'getOpeningHours'>;

/** 같은 장소를 미리보기→상세로 옮겨 다녀도 Google을 다시 부르지 않게 한다(서버도 6시간 캐시). */
const cache = new Map<string, OpeningHours | null>();

export function useOpeningHours(api: HoursApi, placeId: string | null | undefined): OpeningHours | null | undefined {
  const [hours, setHours] = useState<OpeningHours | null | undefined>(() =>
    placeId && cache.has(placeId) ? cache.get(placeId) : undefined,
  );

  useEffect(() => {
    if (!placeId) {
      setHours(null);
      return;
    }
    if (cache.has(placeId)) {
      setHours(cache.get(placeId) ?? null);
      return;
    }
    let active = true;
    setHours(undefined);
    void api
      .getOpeningHours(placeId)
      .then((response) => {
        cache.set(placeId, response.opening_hours);
        if (active) setHours(response.opening_hours);
      })
      .catch(() => {
        // 영업시간은 덤 정보라 실패해도 저장·길찾기 흐름을 막지 않는다.
        if (active) setHours(null);
      });
    return () => {
      active = false;
    };
  }, [api, placeId]);

  return hours;
}

interface Props {
  api: HoursApi;
  placeId: string | null | undefined;
  /** 상세 화면: 배지를 눌러 요일별 영업시간을 펼친다. */
  detailed?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * "영업 중 · 21:00에 닫아요 / 오늘 휴무 / 11:00에 열어요" 한 줄 배지.
 * 정보가 없으면 아무것도 그리지 않는다(빈 칸·"정보 없음"을 만들지 않는다).
 */
export function OpeningHoursBadge({ api, placeId, detailed = false, style }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const hours = useOpeningHours(api, placeId);
  const [expanded, setExpanded] = useState(false);
  if (!hours) return null;
  const state = describeOpeningHours(hours);
  if (state.kind === 'unknown' || !state.label) return null;

  const tone = state.tone;
  const toneColor = tone === 'open' ? colors.mintDeep : tone === 'warn' ? colors.warn : colors.inkFaint;
  const rows = detailed ? weekdayRows(hours) : [];
  const line = (
    <View style={[styles.badge, style]}>
      <View style={[styles.dot, { backgroundColor: toneColor }]} />
      <Text style={[styles.label, { color: tone === 'open' ? colors.ink : colors.inkSoft }]} numberOfLines={2}>
        {state.label}
      </Text>
      {rows.length ? (
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.inkFaint} />
      ) : null}
    </View>
  );

  if (!rows.length) {
    return (
      <View style={styles.wrap} accessibilityLabel={`영업시간 ${state.label}`}>
        {line}
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`영업시간 ${state.label}. 눌러서 요일별 시간 보기`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((open) => !open)}
      >
        {line}
      </PressableScale>
      {expanded ? (
        <View style={styles.rows} accessibilityLabel="요일별 영업시간">
          {rows.map((row) => (
            <View key={`${row.day}-${row.text}`} style={styles.row}>
              <Text style={styles.day}>{row.day}</Text>
              <Text style={styles.text} numberOfLines={2}>
                {row.text}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { gap: spacing.xs, alignSelf: 'flex-start', maxWidth: '100%' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 26,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { ...typography.micro, fontWeight: '600', flexShrink: 1 },
  rows: { gap: 2, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  day: { ...typography.micro, color: colors.inkFaint, width: 14, fontWeight: '600' },
  text: { ...typography.micro, color: colors.inkSoft, flex: 1, fontWeight: '400' },
});
