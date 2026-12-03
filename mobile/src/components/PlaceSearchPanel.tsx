import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Place, PlaceSearchItem } from '../api/types';
import { Confetti } from './Confetti';
import { FadeView } from './FadeView';
import { OperationStatus } from './OperationStatus';
import { PressableScale } from './PressableScale';
import { colors, radius, shadow, spacing, touchSize, typography } from '../theme';
import { planFeedback } from '../utils/feedback';
import { milestoneForSave, type SaveMilestone } from '../utils/milestones';
import { SEARCH_LABELS, categoryForSearchItem, searchItemSubtitle, searchItemToPayload, searchSummary } from '../utils/placeSearch';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { categoryIcon } from './PlaceCard';

export interface PlaceSearchPanelProps {
  api: Pick<ApiClient, 'searchPlaces' | 'createPlace' | 'getMe'>;
  /** 저장이 끝나 홈 목록을 새로고침한다(시트는 열어 둔 채 '지도에서 보기'를 기다린다). */
  onCommitted: (place: Place) => void;
  /** 시트를 닫고 지도로 돌아간다. */
  onClose: () => void;
  /** 검색어가 있을 때만 시트를 열어 둔 채 두는 등, 부모가 필요하면 쓴다. */
  disabled?: boolean;
}

type Phase = 'idle' | 'searching' | 'done';

/**
 * 상호명·주소로 바로 찾아 담는 탭(담기 시트의 `직접 검색`).
 *
 * - 검색은 한 번에 6곳까지. 결과 줄을 누르면 그 자리에서 `POST /api/places`로 저장한다.
 * - 저장 뒤에는 같은 시트에서 완료 카드(폭죽 + 1·5·10·20번째 축하)를 보여 주고,
 *   `지도에서 보기`(닫기) 또는 `계속 담기`(목록 유지)를 고를 수 있다.
 * - 네이티브 Modal을 새로 겹치지 않는다(부모 시트 안의 뷰만 바뀐다).
 */
export function PlaceSearchPanel({ api, onCommitted, onClose, disabled = false }: PlaceSearchPanelProps) {
  const motion = useMotionSettings();
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [items, setItems] = useState<PlaceSearchItem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [saved, setSaved] = useState<Place | null>(null);
  const [milestone, setMilestone] = useState<SaveMilestone | null>(null);
  const inFlight = useRef(false);

  const saveFeedback = useMemo(
    () => planFeedback('save', { userEnabled: motion.userEnabled, systemReduceMotion: motion.systemReduceMotion }),
    [motion.systemReduceMotion, motion.userEnabled],
  );
  const operationPhase = saved
    ? 'saved'
    : savingKey
      ? 'saving'
      : phase === 'searching'
        ? 'working'
        : hasError
          ? 'error'
          : phase === 'idle' ? 'idle' : 'ready';

  const runSearch = useCallback(async () => {
    const text = query.trim();
    if (!text) {
      setMessage(SEARCH_LABELS.empty);
      return;
    }
    if (phase === 'searching') return;
    setPhase('searching');
    setMessage(null);
    setHasError(false);
    setSaved(null);
    setMilestone(null);
    try {
      const response = await api.searchPlaces(text, 6);
      setItems(response.items);
      setPhase('done');
      setMessage(searchSummary(response.items.length, response.warnings));
    } catch (error) {
      setItems([]);
      setPhase('done');
      setHasError(true);
      setMessage(toUserMessage(error));
    }
  }, [api, phase, query]);

  const save = useCallback(
    async (item: PlaceSearchItem, key: string) => {
      if (inFlight.current || disabled) return;
      const payload = searchItemToPayload(item);
      if (!payload) {
        setHasError(true);
        setMessage(SEARCH_LABELS.noCoords);
        return;
      }
      inFlight.current = true;
      setSavingKey(key);
      setMessage(null);
      setHasError(false);
      try {
        const place = await api.createPlace(payload);
        setSaved(place);
        onCommitted(place);
        // 누적 저장 개수는 서버(`/api/auth/me`)가 기준이다(목록 필터와 무관).
        setMilestone(null);
        void api
          .getMe()
          .then((me) => setMilestone(milestoneForSave(me.stats.total)))
          .catch(() => undefined);
      } catch (error) {
        setHasError(true);
        setMessage(toUserMessage(error));
      } finally {
        inFlight.current = false;
        setSavingKey(null);
      }
    },
    [api, disabled, onCommitted],
  );

  /** 완료 카드 닫기: 검색어·결과는 그대로 두고 결과 목록으로 되돌아간다. */
  const keepAdding = useCallback(() => {
    setSaved(null);
    setMilestone(null);
    setMessage(null);
    setHasError(false);
  }, []);

  if (saved) {
    return (
      <View style={styles.savedCard} accessibilityLiveRegion="polite">
        <Confetti burstKey={saved.id} plan={saveFeedback.confetti} />
        <OperationStatus kind="search" phase="saved" compact />
        <View style={styles.savedTop}>
          <View style={styles.savedText}>
            <Text style={styles.savedName} numberOfLines={1}>
              {saved.name}
            </Text>
            <Text style={styles.savedMeta} numberOfLines={1}>
              {[saved.category, saved.address].filter(Boolean).join(' · ') || '위치 확인됨'}
            </Text>
          </View>
        </View>
        {milestone ? (
          <View style={styles.milestone} accessibilityLiveRegion="polite">
            <Text style={styles.milestoneBadge}>{milestone.badge}번째 저장</Text>
            <Text style={styles.milestoneText}>{milestone.message}</Text>
          </View>
        ) : null}
        <View style={styles.savedActions}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={SEARCH_LABELS.searchMore}
            onPress={keepAdding}
            style={[styles.savedButton, styles.savedButtonGhost]}
          >
            <Text style={[styles.savedButtonText, styles.savedButtonTextGhost]}>{SEARCH_LABELS.searchMore}</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={SEARCH_LABELS.openMap}
            onPress={onClose}
            style={[styles.savedButton, styles.savedButtonPrimary]}
          >
            <Text style={[styles.savedButtonText, styles.savedButtonTextPrimary]}>{SEARCH_LABELS.openMap}</Text>
            <Ionicons name="chevron-forward" size={15} color={colors.onPrimary} />
          </PressableScale>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.searchRow}>
        <View style={[styles.inputWrap, phase === 'searching' ? styles.inputWrapBusy : null]}>
          <Ionicons name="search" size={17} color={colors.inkFaint} />
          <TextInput
            value={query}
            onChangeText={(value) => {
              setQuery(value);
              if (message) setMessage(null);
            }}
            placeholder={SEARCH_LABELS.placeholder}
            placeholderTextColor={colors.inkFaint}
            style={styles.input}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            onSubmitEditing={() => void runSearch()}
            accessibilityLabel={SEARCH_LABELS.placeholder}
            editable={!disabled}
          />
          {query ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="검색어 지우기"
              hitSlop={8}
              onPress={() => {
                setQuery('');
                setItems([]);
                setPhase('idle');
                setMessage(null);
              }}
              style={styles.clear}
            >
              <Ionicons name="close-circle" size={17} color={colors.inkFaint} />
            </Pressable>
          ) : null}
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={phase === 'searching' ? '장소 찾는 중' : phase === 'done' ? SEARCH_LABELS.retry : '찾기'}
          accessibilityState={{ disabled: phase === 'searching' || disabled, busy: phase === 'searching' }}
          onPress={() => void runSearch()}
          disabled={phase === 'searching' || disabled}
          style={[styles.searchButton, phase === 'searching' ? styles.searchButtonBusy : null]}
        >
          {phase === 'searching' ? <ActivityIndicator size="small" color={colors.onPrimary} /> : null}
          <Text style={styles.searchButtonText}>{phase === 'searching' ? '찾는 중' : '찾기'}</Text>
        </PressableScale>
      </View>

      <OperationStatus
        kind="search"
        phase={operationPhase}
        detail={operationPhase === 'error' ? message ?? undefined : undefined}
        compact={items.length > 0}
      />

      {phase === 'searching' && items.length === 0 ? (
        <View style={styles.stateBox}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.stateText}>{SEARCH_LABELS.searching}</Text>
        </View>
      ) : items.length > 0 ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.list}
          contentContainerStyle={styles.listContent}
        >
          {items.map((item, index) => {
            const key = `${item.source}:${item.name}:${item.lat ?? ''}:${item.lng ?? ''}:${index}`;
            const busy = savingKey === key;
            return (
              <PressableScale
                key={key}
                accessibilityRole="button"
                accessibilityLabel={busy ? `${item.name} 저장 중` : `${item.name} ${searchItemSubtitle(item)} 내 지도에 담기`}
                accessibilityState={{ disabled: Boolean(savingKey) || disabled, busy }}
                disabled={Boolean(savingKey) || disabled}
                onPress={() => void save(item, key)}
                style={[styles.row, busy ? styles.rowBusy : null]}
              >
                <View style={styles.rowMark}>
                  <Ionicons name={categoryIcon(categoryForSearchItem(item))} size={17} color={colors.inkSoft} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {searchItemSubtitle(item)}
                  </Text>
                </View>
                {busy ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons name="add-circle" size={22} color={colors.accent} />
                )}
              </PressableScale>
            );
          })}
          <Text style={styles.hint}>누르면 바로 내 지도에 담겨요</Text>
        </ScrollView>
      ) : (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>{message ?? '상호명이나 주소로 찾아 담아 보세요.'}</Text>
        </View>
      )}

      {message && items.length > 0 ? (
        <FadeView style={styles.notice}>
          <Text style={styles.noticeText}>{message}</Text>
        </FadeView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.md, minHeight: 180 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  inputWrapBusy: { opacity: 0.8 },
  input: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, paddingVertical: 12 },
  clear: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  searchButton: {
    minWidth: 68,
    height: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  searchButtonBusy: { opacity: 0.7 },
  searchButtonText: { ...typography.micro, color: colors.onPrimary, fontWeight: '700' },
  list: { maxHeight: 320 },
  listContent: { gap: spacing.xs, paddingBottom: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: touchSize + 12,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  rowBusy: { opacity: 0.6 },
  rowMark: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowName: { ...typography.subtitle, color: colors.ink },
  rowMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  hint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', marginTop: spacing.xs },
  stateBox: {
    minHeight: 120,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  stateText: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  notice: { padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted },
  noticeText: { ...typography.micro, color: colors.warn, fontWeight: '600' },
  savedCard: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
    ...shadow.card,
  },
  savedTop: { alignItems: 'center' },
  savedText: { flex: 1, minWidth: 0, gap: 2 },
  savedName: { ...typography.title, color: colors.ink },
  savedMeta: { ...typography.small, color: colors.inkSoft, fontWeight: '500' },
  milestone: { gap: 2, padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.peanutSoft },
  milestoneBadge: { ...typography.micro, color: colors.peanutDeep, fontWeight: '700' },
  milestoneText: { ...typography.small, color: colors.peanutDeep, fontWeight: '600' },
  savedActions: { flexDirection: 'row', gap: spacing.sm },
  savedButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: touchSize,
    borderRadius: radius.md,
  },
  savedButtonGhost: { backgroundColor: colors.surface },
  savedButtonPrimary: { backgroundColor: colors.primary },
  savedButtonText: { ...typography.small, fontWeight: '700' },
  savedButtonTextGhost: { color: colors.ink },
  savedButtonTextPrimary: { color: colors.onPrimary },
});
