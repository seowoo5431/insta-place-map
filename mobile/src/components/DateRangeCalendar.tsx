import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressableScale } from './PressableScale';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { hapticLight } from '../services/haptics';
import {
  CALENDAR_MAX_DATE,
  KOREAN_WEEKDAYS,
  buildMonthGrid,
  formatPartyDateRange,
  monthStart,
  monthTitle,
  selectionSummary,
  shiftMonth,
  tapDate,
  todayKey,
  type CalendarCell,
  type DateRangeSelection,
} from '../utils/calendar';
import { radius, shadow, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface DateRangeCalendarProps {
  visible: boolean;
  covered?: boolean;
  /** 지금 파티에 저장된 만나는 날(YYYY-MM-DD 또는 예전 자유 입력). */
  initialStart?: string | null;
  initialEnd?: string | null;
  /** 여행 테마면 기간 선택 안내를 먼저 보여 주고, 시작일을 크게 안내한다. */
  theme?: string | null;
  onClose: () => void;
  /** 확인을 눌렀을 때. 날짜를 비우면 start·end 모두 null. */
  onConfirm: (range: { start: string | null; end: string | null }) => void;
}

/**
 * 파티 '만나는 날' 달력 시트.
 *
 * - 시작일을 누르면 `땅`, 끝나는 날을 누르면 `콩` 스탬프가 톡 찍혀 둘이 '땅콩'이 된다.
 * - 한 번만 누르고 확인하면 하루짜리. '날짜 없이'도 고를 수 있다.
 * - 오늘 이전은 누를 수 없고, 오늘~2028-12-31 범위다.
 * - 동작 줄이기가 켜져 있으면 애니메이션·햅틱 없이 라벨만 남긴다.
 */
export function DateRangeCalendar({
  visible,
  covered = false,
  initialStart = null,
  initialEnd = null,
  theme = null,
  onClose,
  onConfirm,
}: DateRangeCalendarProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const motion = useMotionSettings();
  const today = useMemo(() => todayKey(), []);

  const initialSelection: DateRangeSelection | null = useMemo(() => {
    const start = (initialStart ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return null;
    const end = (initialEnd ?? '').trim();
    return { start: start.slice(0, 10), end: /^\d{4}-\d{2}-\d{2}/.test(end) ? end.slice(0, 10) : null };
  }, [initialStart, initialEnd]);

  const [selection, setSelection] = useState<DateRangeSelection | null>(initialSelection);
  const [month, setMonth] = useState<Date>(() => monthStart(new Date(`${(initialSelection?.start ?? today).slice(0, 10)}T00:00:00`)));
  const [stamp, setStamp] = useState<{ key: string; label: '땅' | '콩' } | null>(null);
  const [celebrate, setCelebrate] = useState<string | null>(null);

  const stampScale = useRef(new Animated.Value(1)).current;
  const celebrateAnim = useRef(new Animated.Value(0)).current;

  // 열 때마다 저장된 날짜에서 다시 시작한다.
  useEffect(() => {
    if (!visible) return;
    setSelection(initialSelection);
    const base = initialSelection?.start ?? today;
    setMonth(monthStart(new Date(`${base}T00:00:00`)));
    setStamp(null);
    setCelebrate(null);
  }, [initialSelection, today, visible]);

  useEffect(() => {
    if (!celebrate) return;
    const timer = setTimeout(() => setCelebrate(null), 700);
    return () => clearTimeout(timer);
  }, [celebrate]);

  const pop = useCallback(
    (label: '땅' | '콩') => {
      if (!motion.animated) return;
      stampScale.setValue(0.8);
      Animated.sequence([
        Animated.timing(stampScale, { toValue: 1.15, duration: 90, useNativeDriver: true }),
        Animated.timing(stampScale, { toValue: 1, duration: 110, useNativeDriver: true }),
      ]).start();
      void hapticLight(label === '땅' ? 'tap' : 'select');
    },
    [motion.animated, stampScale],
  );

  const showCelebration = useCallback(
    (text: string) => {
      setCelebrate(text);
      if (!motion.animated) return;
      celebrateAnim.setValue(0);
      Animated.timing(celebrateAnim, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    },
    [celebrateAnim, motion.animated],
  );

  const pick = useCallback(
    (cell: CalendarCell) => {
      if (cell.disabled) return;
      const next = tapDate(selection, cell.key);
      const completing = Boolean(selection?.start) && !selection?.end && Boolean(next.end);
      setSelection(next);
      const label: '땅' | '콩' = next.end ? '콩' : '땅';
      setStamp({ key: next.end && label === '콩' ? cell.key : next.start, label: next.end ? '콩' : '땅' });
      // 첫 탭이면 시작 칸에 '땅'을 남긴다(둘째 탭 뒤에도 시작 칸 라벨 유지).
      pop(label);
      if (completing && next.end) {
        showCelebration(`땅콩! ${formatPartyDateRange(next.start, next.end)}`);
      }
    },
    [pop, selection, showCelebration],
  );

  const rows = useMemo(
    () => buildMonthGrid(month, today, CALENDAR_MAX_DATE, selection),
    [month, selection, today],
  );

  const earliest = useMemo(() => monthStart(new Date(`${today}T00:00:00`)), [today]);
  const latest = useMemo(() => monthStart(new Date(`${CALENDAR_MAX_DATE}T00:00:00`)), []);
  const canGoBack = month.getTime() > earliest.getTime();
  const canGoForward = month.getTime() < latest.getTime();

  const confirm = useCallback(() => {
    if (!selection) {
      onConfirm({ start: null, end: null });
      return;
    }
    const end = selection.end && selection.end !== selection.start ? selection.end : null;
    onConfirm({ start: selection.start, end });
  }, [onConfirm, selection]);

  const hint =
    theme === '여행'
      ? '시작일과 끝나는 날을 차례로 눌러 주세요'
      : '시작일을 눌러 주세요 · 한 번만 누르면 하루';

  const startStampKey = stamp?.label === '땅' ? stamp.key : null;
  const endStampKey = stamp?.label === '콩' ? stamp.key : null;

  return (
    <Modal visible={visible && !covered} transparent animationType={motion.animated ? 'fade' : 'none'} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} accessibilityLabel="달력 닫기" onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
        <View style={styles.grabber} />
        <View style={styles.head}>
          <View style={styles.headText}>
            <Text style={styles.title}>만나는 날 고르기</Text>
            <Text style={styles.hint}>{hint}</Text>
          </View>
          {celebrate ? (
            <Animated.View
              style={[
                styles.celebrate,
                {
                  opacity: motion.animated ? celebrateAnim : 1,
                  transform: [
                    {
                      translateY: motion.animated
                        ? celebrateAnim.interpolate({ inputRange: [0, 1], outputRange: [6, 0] })
                        : 0,
                    },
                  ],
                },
              ]}
            >
              <Ionicons name="checkmark-circle" size={16} color={colors.mintDeep} accessible={false} />
              <Text style={styles.celebrateText} numberOfLines={1}>
                {celebrate}
              </Text>
            </Animated.View>
          ) : (
            <Text style={styles.summary} numberOfLines={1}>
              {selectionSummary(selection)}
            </Text>
          )}
        </View>

        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="이전 달"
            accessibilityState={{ disabled: !canGoBack }}
            disabled={!canGoBack}
            onPress={() => setMonth((current) => shiftMonth(current, -1))}
            style={[styles.monthButton, !canGoBack ? styles.monthButtonOff : null]}
          >
            <Ionicons name="chevron-back" size={20} color={canGoBack ? colors.ink : colors.inkFaint} />
          </Pressable>
          <Text style={styles.monthText}>{monthTitle(month)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="다음 달"
            accessibilityState={{ disabled: !canGoForward }}
            disabled={!canGoForward}
            onPress={() => setMonth((current) => shiftMonth(current, 1))}
            style={[styles.monthButton, !canGoForward ? styles.monthButtonOff : null]}
          >
            <Ionicons name="chevron-forward" size={20} color={canGoForward ? colors.ink : colors.inkFaint} />
          </Pressable>
        </View>

        <View style={styles.weekRow}>
          {KOREAN_WEEKDAYS.map((day, index) => (
            <Text
              key={day}
              style={[styles.weekday, index === 0 ? styles.weekdaySun : null, index === 6 ? styles.weekdaySat : null]}
            >
              {day}
            </Text>
          ))}
        </View>

        {rows.map((row, rowIndex) => (
          <View key={`row-${rowIndex}`} style={styles.weekRow}>
            {row.map((cell, cellIndex) => {
              if (!cell) return <View key={`blank-${rowIndex}-${cellIndex}`} style={styles.cell} />;
              const isStart = cell.key === selection?.start;
              const isEnd = Boolean(selection?.end) && cell.key === selection?.end;
              const inRange = cell.inRange && !isStart && !isEnd;
              return (
                <Pressable
                  key={cell.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${cell.day}일${isStart ? ', 시작일' : ''}${isEnd ? ', 끝나는 날' : ''}${cell.disabled ? ', 선택 불가' : ''}`}
                  accessibilityState={{ selected: isStart || isEnd, disabled: cell.disabled }}
                  disabled={cell.disabled}
                  onPress={() => pick(cell)}
                  style={[
                    styles.cell,
                    inRange ? styles.cellRange : null,
                    isStart || isEnd ? styles.cellEdge : null,
                    cell.isToday && !isStart && !isEnd ? styles.cellToday : null,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.4}
                    style={[
                      styles.dayText,
                      cell.disabled ? styles.dayTextOff : null,
                      isStart || isEnd ? styles.dayTextOn : null,
                    ]}
                  >
                    {cell.day}
                  </Text>
                  {cell.key === startStampKey || cell.key === endStampKey ? (
                    <Animated.Text
                      allowFontScaling={false}
                      style={[
                        styles.stamp,
                        { transform: [{ scale: motion.animated ? stampScale : 1 }] },
                      ]}
                    >
                      {cell.key === startStampKey ? '땅' : '콩'}
                    </Animated.Text>
                  ) : isStart ? (
                    <Text style={styles.stamp} allowFontScaling={false}>땅</Text>
                  ) : isEnd ? (
                    <Text style={styles.stamp} allowFontScaling={false}>콩</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}

        <View style={styles.footer}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="날짜 없이"
            onPress={() => onConfirm({ start: null, end: null })}
            style={styles.clearButton}
          >
            <Text style={styles.clearText}>날짜 없이</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${selectionSummary(selection)}로 정하기`}
            onPress={confirm}
            style={styles.confirmButton}
          >
            <Text style={styles.confirmText}>확인</Text>
          </PressableScale>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.xs,
    ...shadow.floating,
  },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.sm },
  head: { gap: 2, minHeight: 48, justifyContent: 'center' },
  headText: { gap: 2 },
  title: { ...typography.subtitle, color: colors.ink },
  hint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  summary: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  celebrate: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  celebrateText: { ...typography.micro, color: colors.accentDark, fontWeight: '700', flexShrink: 1 },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.xs },
  monthButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthButtonOff: { opacity: 0.35 },
  monthText: { ...typography.subtitle, color: colors.ink },
  weekRow: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', ...typography.micro, color: colors.inkFaint, paddingVertical: 4 },
  weekdaySun: { color: colors.coral },
  weekdaySat: { color: colors.inkSoft },
  cell: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    marginVertical: 1,
  },
  cellRange: { backgroundColor: colors.peanutSoft, borderRadius: 0 },
  cellEdge: { backgroundColor: colors.peanut },
  cellToday: { backgroundColor: colors.card },
  // 7열 셀(약 45px)에서 큰 글씨가 칸을 넘지 않게 1.4배까지만.
  dayText: { fontSize: 14, color: colors.ink },
  dayTextOff: { color: colors.inkFaint, opacity: 0.45 },
  dayTextOn: { color: colors.ink, fontWeight: '700' },
  stamp: { fontSize: 9, lineHeight: 11, color: colors.ink, fontWeight: '700' },
  footer: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  clearButton: { minHeight: 48, paddingHorizontal: spacing.lg, borderRadius: radius.pill, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  clearText: { ...typography.subtitle, color: colors.inkSoft },
  confirmButton: { flex: 1, minHeight: 48, borderRadius: radius.pill, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  confirmText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
});
