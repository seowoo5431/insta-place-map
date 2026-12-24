import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Share, StyleSheet, Switch, TextInput, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { shareUrlWithRef } from '../utils/shareRef';
import { toUserMessage } from '../api/client';
import type { MetaResponse, Place, SharedCollection, SharedCollectionSummary } from '../api/types';
import { confirmAction } from '../utils/confirmAction';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { ErrorNotice } from '../components/ErrorNotice';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { opacity, radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface ShareMapScreenProps {
  api: ApiClient;
  meta: MetaResponse | null;
  onClose: () => void;
  /** 만든 링크를 바로 열어 볼 때. */
  onOpenCollection: (slug: string) => void;
  /** 공유를 만들거나 폐기한 뒤(개수 배지 등) 새로 고침. */
  onChanged?: () => void;
}

/**
 * 내 지도 공유하기 (issue #11).
 *
 * 제목을 붙여 공유 링크를 만들고, 카카오톡·문자로 보낼 수 있게 공유 시트를 연다.
 * 받은 사람은 `/m/{slug}` 미리보기에서 "통째로 내 지도에 담기"를 누른다.
 */
export function ShareMapScreen({ api, meta, onClose, onOpenCollection, onChanged }: ShareMapScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [places, setPlaces] = useState<Place[]>([]);
  const [shares, setShares] = useState<SharedCollectionSummary[]>([]);
  const [tag, setTag] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [includeNotes, setIncludeNotes] = useState(false);
  // '다녀옴 · 또 갈래요' 배지 공개(#26). 기본 비공개.
  const [includeVisits, setIncludeVisits] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<SharedCollection | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 당겨서 새로고침(#12).
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [mine, collections] = await Promise.all([
        api.listPlaces({ limit: 500 }),
        api.listCollections(),
      ]);
      setPlaces(mine.items);
      setShares(collections.items);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const tagged = useMemo(
    () => (tag ? places.filter((place) => place.tags.includes(tag)) : places),
    [places, tag],
  );

  const suggestedTitle = useMemo(() => {
    if (tag) return `${tag} 코스`;
    const regions = [...new Set(places.map((place) => place.region).filter(Boolean))] as string[];
    return regions.length === 1 ? `${regions[0]} 코스` : '내 땅콩 지도 전체';
  }, [places, tag]);

  const effectiveTitle = titleTouched ? title : suggestedTitle;

  const create = useCallback(async () => {
    const value = effectiveTitle.trim();
    if (!value) {
      setNotice('코스 이름을 넣어 주세요');
      return;
    }
    if (!tagged.length) {
      setNotice('공유할 장소가 없어요. 먼저 장소를 저장해 주세요');
      return;
    }
    setCreating(true);
    setNotice(null);
    try {
      const collection = await api.createCollection({
        title: value,
        description: description.trim() || null,
        tag: tag,
        include_notes: includeNotes,
        include_visits: includeVisits,
      });
      setResult(collection);
      setShares((current) => [collection, ...current]);
      hapticLight('success');
      onChanged?.();
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setCreating(false);
    }
  }, [api, description, effectiveTitle, includeNotes, includeVisits, onChanged, tag, tagged.length]);

  const shareLink = useCallback(async (collection: SharedCollectionSummary) => {
    try {
      // `url` 은 넘기지 않는다 — message 안의 주소로 카톡이 미리보기 카드를 한 장만 만든다.
      await Share.share({
        message: `${collection.title} · ${collection.place_count}곳\n${shareUrlWithRef(collection)}\n\n땅콩에서 통째로 내 지도에 담을 수 있어요`,
        title: collection.title,
      });
    } catch (err) {
      setNotice(toUserMessage(err));
    }
  }, []);

  const remove = useCallback(
    async (slug: string) => {
      try {
        await api.deleteCollection(slug);
        setShares((current) => current.filter((item) => item.slug !== slug));
        setResult((current) => (current && current.slug === slug ? null : current));
        setNotice('공유 링크를 폐기했어요');
        onChanged?.();
      } catch (err) {
        setNotice(toUserMessage(err));
      }
    },
    [api, onChanged],
  );

  /** 휴지통: 받은 사람의 링크가 곧바로 404가 되므로 한 번 확인한 뒤에만 폐기한다. */
  const requestRemove = useCallback(
    (item: SharedCollectionSummary) => {
      confirmAction({
        title: '공유 링크를 폐기할까요?',
        message: `'${item.title}' 링크가 바로 사라져요. 이미 보낸 사람은 더 이상 열 수 없고 되돌릴 수 없어요.`,
        confirmLabel: '폐기',
        onConfirm: () => void remove(item.slug),
      });
    },
    [remove],
  );

  useAndroidBack(onClose);

  const tags = meta?.tags ?? [];
  // 장소가 하나도 없는 태그는 칩으로 보여 주지 않는다(골라도 만들 수 없어 이유를 알 수 없다).
  const tagCounts = tags
    .map((value) => ({ value, count: places.filter((place) => place.tags.includes(value)).length }))
    .filter((item) => item.count > 0);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="뒤로" onPress={onClose} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text style={styles.title}>내 땅콩 지도 공유</Text>
          <Text style={styles.subtitle}>함께 담는 지도</Text>
        </View>
      </View>

      {notice ? (
        <View style={styles.notice}>
          <Ionicons name="information-circle" size={16} color={colors.accent} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorWrap}>
          <ErrorNotice message={error} onRetry={() => void load()} />
        </View>
      ) : null}

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 40 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              try {
                await load();
              } finally {
                setRefreshing(false);
              }
            }}
          />
        }>
        <View style={styles.card}>
          <Text style={styles.label}>코스 이름</Text>
          <TextInput
            value={effectiveTitle}
            onChangeText={(value) => {
              setTitleTouched(true);
              setTitle(value);
            }}
            placeholder="예) 성수동 데이트 코스"
            placeholderTextColor={colors.inkFaint}
            maxLength={60}
            style={styles.input}
          />

          <Text style={[styles.label, styles.labelGap]}>한줄 소개 (선택)</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="예) 성수 골목 카페 3곳과 저녁 코스"
            placeholderTextColor={colors.inkFaint}
            maxLength={200}
            style={styles.input}
          />

          <Text style={[styles.label, styles.labelGap]}>공유 범위</Text>
          <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <PressableScale
              accessibilityRole="button"
              accessibilityState={{ selected: tag === null }}
              onPress={() => setTag(null)}
              style={[styles.chip, tag === null ? styles.chipOn : null]}
            >
              <Text style={[styles.chipText, tag === null ? styles.chipTextOn : null]}>
                내 지도 전체 {places.length}곳
              </Text>
            </PressableScale>
            {tagCounts.map(({ value, count }) => {
              const on = tag === value;
              return (
                <PressableScale
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setTag(on ? null : value)}
                  style={[styles.chip, on ? styles.chipOn : null]}
                >
                  <Text style={[styles.chipText, on ? styles.chipTextOn : null]}>
                    {value} {count}곳
                  </Text>
                </PressableScale>
              );
            })}
          </ScrollView>

          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.switchTitle}>내 메모·별점도 함께 공개</Text>
              <Text style={styles.switchHint}>끄면 이름·메뉴·위치만 공개</Text>
            </View>
            <Switch
              value={includeNotes}
              onValueChange={setIncludeNotes}
              trackColor={{ false: colors.line, true: colors.accent }}
              thumbColor={colors.white}
            />
          </View>

          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.switchTitle}>'다녀옴 · 또 갈래요' 배지 보여 주기</Text>
              <Text style={styles.switchHint}>기본 비공개 · 켜면 공개</Text>
            </View>
            <Switch
              value={includeVisits}
              onValueChange={setIncludeVisits}
              trackColor={{ false: colors.line, true: colors.accent }}
              thumbColor={colors.white}
            />
          </View>

          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="공유 링크 만들기"
            accessibilityState={{ disabled: creating || !tagged.length }}
            disabled={creating || !tagged.length}
            onPress={() => void create()}
            style={[styles.primaryButton, creating || !tagged.length ? styles.primaryButtonOff : null]}
          >
            <Text style={styles.primaryText}>
              {creating ? '만드는 중…' : `${tagged.length}곳으로 공유 링크 만들기`}
            </Text>
          </PressableScale>
          {!loading && places.length === 0 ? (
            <Text style={styles.emptyHint}>저장한 장소가 없어요</Text>
          ) : null}
        </View>

        {result ? (
          <View style={[styles.card, styles.resultCard]}>
            <View style={styles.resultHead}>
              <Ionicons name="link" size={16} color={colors.mint} />
              <Text style={styles.resultTitle}>{result.title}</Text>
            </View>
            <Text selectable style={styles.resultUrl}>
              {shareUrlWithRef(result)}
            </Text>
            <Text style={styles.resultHint}>
              {result.place_count}곳이 담겼어요. 카카오톡·문자에 붙이면 미리보기가 뜨고, 받은 사람은 한 번에
              자기 지도로 가져갈 수 있어요.
            </Text>
            <View style={styles.resultActions}>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="링크 공유하기"
                onPress={() => void shareLink(result)}
                containerStyle={styles.resultSlot} style={styles.resultPrimary}
              >
                <Text style={styles.resultPrimaryText}>공유하기</Text>
              </PressableScale>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="공유 페이지 열기"
                onPress={() => onOpenCollection(result.slug)}
                containerStyle={styles.resultSlot} style={styles.resultGhost}
              >
                <Text style={styles.resultGhostText}>미리보기</Text>
              </PressableScale>
            </View>
          </View>
        ) : null}

        <View style={styles.listHead}>
          <Text style={styles.listTitle}>내가 만든 공유 링크</Text>
          {loading ? <ActivityIndicator color={colors.accent} /> : null}
        </View>

        {shares.length === 0 && !loading ? (
          <Text style={styles.emptyHint}>아직 만든 공유 링크가 없어요.</Text>
        ) : null}

        {shares.map((item) => (
          <View key={item.slug} style={styles.shareItem}>
            <View style={styles.shareBody}>
              <Text style={styles.shareTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.shareMeta}>
                {item.place_count}곳 · 열람 {item.view_count} · 담김 {item.clone_count}
              </Text>
            </View>
            <PressableScale hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`${item.title} 열기`}
              onPress={() => onOpenCollection(item.slug)}
              style={styles.iconButton}
            >
              <Ionicons name="open-outline" size={16} color={colors.inkSoft} />
            </PressableScale>
            <PressableScale hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`${item.title} 공유하기`}
              onPress={() => void shareLink(item)}
              style={styles.iconButton}
            >
              <Ionicons name="share-outline" size={16} color={colors.inkSoft} />
            </PressableScale>
            <PressableScale hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`${item.title} 폐기`}
              onPress={() => requestRemove(item)}
              style={styles.iconButton}
            >
              <Ionicons name="trash-outline" size={16} color={colors.danger} />
            </PressableScale>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  notice: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.accentSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  noticeText: { ...typography.caption, color: colors.accentDark, flex: 1 },
  errorWrap: { paddingHorizontal: spacing.screen },
  errorBanner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: { ...typography.caption, color: colors.danger, flex: 1, fontFamily: fontFamily.regular },
  retry: { ...typography.caption, color: colors.danger, textDecorationLine: 'underline' },
  body: { padding: spacing.lg, gap: spacing.md },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card, borderCurve: 'continuous',
    padding: spacing.lg,
    gap: 8,
  },
  label: { ...typography.caption, color: colors.inkFaint },
  labelGap: { marginTop: spacing.md },
  input: {
    borderRadius: radius.control, borderCurve: 'continuous',
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.ink,
    // 카드(#F6F7F9) 안에서 입력칸이 보이도록 한 단계 밝은 면 + 헤어라인을 준다(C-1).
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  chipRow: { gap: 8, paddingVertical: 2, paddingRight: spacing.lg },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.primary },
  chipTextOn: { color: colors.onPrimary },
  chipText: { ...typography.caption, color: colors.inkSoft, fontSize: 12 },

  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  switchText: { flex: 1, gap: 2 },
  switchTitle: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  switchHint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  primaryButton: {
    marginTop: spacing.lg,
    paddingVertical: 16,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  primaryButtonOff: { opacity: opacity.disabled },
  primaryText: { ...typography.heading, color: colors.onPrimary, fontFamily: fontFamily.bold },
  emptyHint: { ...typography.small, color: colors.inkFaint, marginTop: spacing.sm, textAlign: 'center' },
  resultCard: { borderColor: colors.mintSoft, backgroundColor: colors.mintSoft },
  resultHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  resultTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  resultUrl: { ...typography.small, color: colors.inkSoft, marginTop: 4 },
  resultHint: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular, lineHeight: 17, marginTop: 4 },
  resultActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  resultSlot: { flex: 1 },
  resultPrimary: {
    paddingVertical: 12,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.ink,
    alignItems: 'center',
  },
  resultPrimaryText: { ...typography.small, color: colors.onPrimary, fontFamily: fontFamily.bold },
  resultGhost: {
    paddingVertical: 12,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.card,
    alignItems: 'center',
  },
  resultGhostText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  listHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  listTitle: { ...typography.heading, color: colors.ink },
  shareItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  shareBody: { flex: 1, gap: 2 },
  shareTitle: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  shareMeta: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  iconButton: {
    width: 32,
    height: 32,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
});