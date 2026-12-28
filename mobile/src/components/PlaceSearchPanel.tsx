import { useCallback, useRef, useState, useMemo } from 'react';
import { SearchSession } from '../utils/searchSession';
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Place, PlaceSearchItem } from '../api/types';
import { Button } from './Button';
import { FadeView } from './FadeView';
import { OperationStatus } from './OperationStatus';
import { PressableScale } from './PressableScale';
import { haptic } from '../services/haptics';
import { radius, shadow, spacing, touchSize, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import {
  SEARCH_LABELS, categoryForSearchItem, normalizeSearchText, searchItemDistanceLabel, searchItemRegion,
  searchItemSubtitle, searchItemToPayload, searchSummary, searchResultNumber,
} from '../utils/placeSearch';
import { categoryIcon } from './PlaceCard';
import { AppText as Text } from './AppText';

export interface PlaceSearchPanelProps {
  api: Pick<ApiClient, 'searchPlaces' | 'createPlace'>;
  /** 저장이 끝나 홈 목록을 새로고침한다(시트는 열어 둔 채 '지도에서 보기'를 기다린다). */
  onCommitted: (place: Place) => void;
  /** 시트를 닫고 지도로 돌아간다. */
  onClose: () => void;
  /** 검색어가 있을 때만 시트를 열어 둔 채 두는 등, 부모가 필요하면 쓴다. */
  disabled?: boolean;
  initialQuery?: string;
}

type Phase = 'idle' | 'searching' | 'done';

/**
 * 상호명·주소로 바로 찾아 담는 탭(담기 시트의 `직접 검색`).
 *
 * - 검색은 한 번에 6곳까지. 결과 줄을 누르면 그 자리에서 `POST /api/places`로 저장한다.
 * - 저장 뒤에는 같은 시트에서 장소 이름과 완료 상태를 보여 주고,
 *   `지도에서 보기`(닫기) 또는 `계속 담기`(목록 유지)를 고를 수 있다.
 * - 네이티브 Modal을 새로 겹치지 않는다(부모 시트 안의 뷰만 바뀐다).
 */
export function PlaceSearchPanel({ api, onCommitted, onClose, disabled = false, initialQuery = '' }: PlaceSearchPanelProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [query, setQuery] = useState(initialQuery);
  const [phase, setPhase] = useState<Phase>('idle');
  const [items, setItems] = useState<PlaceSearchItem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [saved, setSaved] = useState<Place | null>(null);
  const inFlight = useRef(false);
  const [session] = useState(() => new SearchSession<PlaceSearchItem>());
  const editQuery = (value: string) => {
    session.reset();
    setQuery(value);
    setItems([]);
    setPhase('idle');
    setMessage(null);
    setHasError(false);
  };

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
    // 자모 분리(NFD)로 들어온 한글도 완성형으로 맞춰 찾는다(서버·API 클라이언트와 같은 규칙).
    const text = normalizeSearchText(query);
    if (!text) {
      setMessage(SEARCH_LABELS.empty);
      return;
    }
    const finish = session.begin();
    if (!finish) return;
    setItems([]);
    setPhase('searching');
    setMessage(null);
    setHasError(false);
    setSaved(null);
    try {
      const response = await api.searchPlaces(text, 6);
      if (!finish(response.items)) return;
      setItems(response.items);
      setPhase('done');
      setMessage(searchSummary(response.items.length, response.warnings));
    } catch (error) {
      if (!finish([])) return;
      setItems([]);
      setPhase('done');
      setHasError(true);
      setMessage(toUserMessage(error));
    }
  }, [api, query, session]);

  const save = useCallback(
    async (item: PlaceSearchItem, key: string) => {
      if (inFlight.current || disabled || !session.contains(item)) return;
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
        const place = await api.createPlace(payload, { reuseExisting: true });
        void haptic('success');
        setSaved(place);
        onCommitted(place);
      } catch (error) {
        setHasError(true);
        setMessage(toUserMessage(error));
      } finally {
        inFlight.current = false;
        setSavingKey(null);
      }
    },
    [api, disabled, onCommitted, session],
  );

  /** 완료 카드 닫기: 검색어·결과는 그대로 두고 결과 목록으로 되돌아간다. */
  const keepAdding = useCallback(() => {
    setSaved(null);
    setMessage(null);
    setHasError(false);
  }, []);

  if (saved) {
    const duplicate = saved.duplicate === true;
    return (
      <View style={styles.savedCard} accessibilityLiveRegion="polite">
        <View style={styles.savedTop}>
          <View style={styles.savedMark}>
            <Ionicons name={duplicate ? 'bookmark' : 'checkmark'} size={20} color={colors.onPrimary} />
          </View>
          <View style={styles.savedText}>
            <Text kind="tight" style={styles.savedName}>{duplicate ? '이미 내 지도에 있는 곳이에요' : '장소를 저장했어요'}</Text>
            <Text kind="tight" style={styles.savedMeta} numberOfLines={2}>
              {duplicate ? saved.address || saved.region || saved.name : saved.name}
            </Text>
          </View>
        </View>
        <View style={styles.savedActions}>
          <Button label={duplicate ? '기존 장소 보기' : SEARCH_LABELS.openMap} onPress={onClose} fullWidth />
          <Button label={SEARCH_LABELS.searchMore} onPress={keepAdding} variant="ghost" fullWidth />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.searchRow}>
        <View style={[styles.inputWrap, phase === 'searching' ? styles.inputWrapBusy : null]}>
          <Ionicons name="search" size={16} color={colors.inkFaint} />
          <TextInput
            value={query}
            onChangeText={editQuery}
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
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="검색어 지우기"
              hitSlop={8}
              intensity="chip"
              onPress={() => editQuery('')}
              style={styles.clear}
            >
              <Ionicons name="close-circle" size={16} color={colors.inkFaint} />
            </PressableScale>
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
          <Text kind="tight" style={styles.searchButtonText}>{phase === 'searching' ? '찾는 중' : '찾기'}</Text>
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
            const category = categoryForSearchItem(item);
            const region = searchItemRegion(item);
            const distance = searchItemDistanceLabel(item);
            // 2026-12-17 AI 테스터(현식): 같은 이름의 지점이 `쇼핑 · 광장시장` 처럼만 보여 어떤 곳인지
            // 가릴 수 없었다(주소는 접근성 라벨에만 있었다). 주소를 화면에도 한 줄로 보여 준다.
            const address = (item.road_address || item.address || '').trim();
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
                <Text kind="tight" style={styles.rowNumber}>{searchResultNumber(index)}</Text>
                <View style={styles.rowMark}>
                  <Ionicons name={categoryIcon(category)} size={16} color={colors.inkSoft} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text kind="tight" style={styles.rowMeta} numberOfLines={1}>
                    {[category, region].filter(Boolean).join(' · ')}
                  </Text>
                  {address && address !== region ? (
                    <Text kind="tight" style={styles.rowAddress} numberOfLines={1}>{address}</Text>
                  ) : null}
                </View>
                {distance ? <Text kind="tight" style={styles.rowDistance}>{distance}</Text> : null}
                {busy ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Ionicons name="add-circle" size={24} color={colors.accent} />
                )}
              </PressableScale>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>{message ?? SEARCH_LABELS.placeholder}</Text>
        </View>
      )}

      {message && items.length > 0 ? (
        <FadeView style={styles.notice}>
          <Text kind="tight" style={styles.noticeText}>{message}</Text>
        </FadeView>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  root: { gap: spacing.md, minHeight: 180 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  inputWrapBusy: { opacity: 0.8 },
  input: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, paddingVertical: 12 },
  clear: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  searchButton: {
    minWidth: 68,
    height: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  searchButtonBusy: { opacity: 0.7 },
  searchButtonText: { ...typography.caption, color: colors.onPrimary, fontFamily: fontFamily.bold },
  list: { maxHeight: 320 },
  // 마지막 줄이 홈 인디케이터에 붙지 않게 아래를 조금 더 비운다.
  listContent: { gap: spacing.xs, paddingBottom: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: touchSize + 12,
    paddingVertical: 8,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  rowBusy: { opacity: 0.6 },
  rowMark: {
    width: 36,
    height: 36,
    borderRadius: 12, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowNumber: { ...typography.caption, color: colors.inkFaint, minWidth: 16, textAlign: 'center' },
  rowDistance: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium },
  rowName: { ...typography.heading, color: colors.ink },
  rowMeta: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.medium },
  rowAddress: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  hint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, textAlign: 'center', marginTop: spacing.xs },
  stateBox: {
    minHeight: 120,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  stateText: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  notice: { padding: spacing.sm, borderRadius: radius.chip, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  noticeText: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.medium },
  savedCard: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.card, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
    ...shadow.sm,
  },
  savedMark: {
    width: 32,
    height: 32,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  savedTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  savedText: { flex: 1, minWidth: 0, gap: 2 },
  savedName: { ...typography.heading, color: colors.ink },
  savedMeta: { ...typography.body, color: colors.inkSoft },
  savedActions: { gap: spacing.xs },
  savedHint: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.medium },
});
