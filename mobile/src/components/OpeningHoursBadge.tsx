import {  useEffect, useState, useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { OpeningHours } from '../api/types';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { describeOpeningHours, weekdayRows } from '../utils/openingHours';
import { cachedOpeningHours, fetchOpeningHours } from '../services/venueInfo';
import { hydrateVenueInfo, subscribeVenueInfo } from '../services/venueInfoCache';
import { PressableScale } from './PressableScale';
import { AppText as Text } from './AppText';

// 영업시간은 이제 상세 묶음(`/venue-bundle`) 한 요청으로 함께 온다. 예전 서버면 개별 요청으로 되돌아간다.
type HoursApi = Pick<ApiClient, 'baseUrl' | 'getOpeningHours' | 'getVenueBundle'>;

/**
 * 영업시간도 사진·메뉴와 같은 캐시를 쓴다(2026-12-13).
 *
 * 예전에는 이 파일 안의 `Map` 하나뿐이라 앱을 끄면 사라졌고, 핀을 누른 뒤에야 서버를 불렀다.
 * 지금은 백그라운드 프리페치가 담아 둔 값을 첫 렌더에서 동기적으로 꺼내(12시간) 즉시 배지를
 * 그리고, 없을 때만 서버를 부른다. 영업 중/닫음 문구는 받은 요일별 시간으로 그때그때 계산한다.
 */
export function useOpeningHours(api: HoursApi, placeId: string | null | undefined): OpeningHours | null | undefined {
  hydrateVenueInfo();
  const [hours, setHours] = useState<OpeningHours | null | undefined>(() =>
    placeId ? cachedOpeningHours(placeId) : undefined,
  );

  useEffect(() => {
    if (!placeId) {
      setHours(null);
      return undefined;
    }
    const cached = cachedOpeningHours(placeId);
    if (cached) {
      setHours(cached);
      return undefined;
    }
    let active = true;
    setHours(undefined);
    void fetchOpeningHours(api, placeId)
      .then((next) => {
        if (active) setHours(next);
      })
      .catch(() => {
        // 영업시간은 덤 정보라 실패해도 저장·길찾기 흐름을 막지 않는다.
        if (active) setHours(null);
      });
    return () => {
      active = false;
    };
  }, [api, placeId]);

  // 앱 시작 시 저장소에서 올라온 값·프리페치가 담은 값을 바로 반영한다.
  useEffect(() => {
    if (!placeId) return undefined;
    return subscribeVenueInfo(() => {
      const cached = cachedOpeningHours(placeId);
      if (cached) setHours(cached);
    });
  }, [placeId]);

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
  const toneColor = tone === 'open' ? colors.mintDeep : tone === 'warn' ? colors.accent : colors.inkFaint;
  const rows = detailed ? weekdayRows(hours) : [];
  const line = (
    <View style={[styles.badge, style]}>
      <View style={[styles.dot, { backgroundColor: toneColor }]} />
      <Text kind="tight" style={[styles.label, { color: tone === 'open' ? colors.ink : colors.inkSoft }]} numberOfLines={2}>
        {state.label}
      </Text>
      {rows.length ? (
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkFaint} />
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
              <Text kind="tight" style={styles.day}>{row.day}</Text>
              <Text kind="tight" style={styles.text} numberOfLines={2}>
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
    gap: 8,
    minHeight: 24,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  dot: { width: 8, height: 8, borderRadius: 4, borderCurve: 'continuous' },
  label: { ...typography.caption, fontFamily: fontFamily.medium, flexShrink: 1 },
  rows: { gap: 2, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  day: { ...typography.caption, color: colors.inkFaint, width: 16, fontFamily: fontFamily.medium },
  text: { ...typography.caption, color: colors.inkSoft, flex: 1, fontFamily: fontFamily.regular },
});
