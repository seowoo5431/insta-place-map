import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { ApiError, toUserMessage } from '../api/client';
import type { SharedCollection, SharedCollectionPlace } from '../api/types';
import { categoryIcon } from '../components/PlaceCard';
import { colors, radius, spacing, typography } from '../theme';

export interface SharedMapScreenProps {
  api: ApiClient;
  slug: string;
  onClose: () => void;
  /** 통째로 담은 뒤 내 지도(홈) 목록·숫자를 새로 고친다. */
  onImported?: () => void;
}

/**
 * 공유된 지도·코스 열람 + 통째로 담기 (issue #11).
 *
 * 카카오톡에서 받은 링크(`https://…/m/{slug}`)를 앱으로 열면(`pinmap://m/{slug}`)
 * 이 화면이 뜬다. 장소를 훑어보고 한 번에 내 지도로 가져온다(중복은 건너뛴다).
 */
export function SharedMapScreen({ api, slug, onClose, onImported }: SharedMapScreenProps) {
  const insets = useSafeAreaInsets();
  const [collection, setCollection] = useState<SharedCollection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [imported, setImported] = useState<{ created: number; skipped: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMissing(false);
    try {
      const data = await api.getCollection(slug);
      setCollection(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setMissing(true);
      else setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api, slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const clone = useCallback(async () => {
    if (cloning || !collection) return;
    setCloning(true);
    try {
      const result = await api.cloneCollection(collection.slug);
      setImported({ created: result.created_count, skipped: result.skipped_count });
      onImported?.();
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) {
        setError('로그인이 필요해요. 로그인한 뒤 다시 담아 주세요.');
      } else {
        setError(toUserMessage(err));
      }
    } finally {
      setCloning(false);
    }
  }, [api, cloning, collection, onImported]);

  const alreadyAll = collection ? collection.items.every((item) => item.already_saved) : false;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>공유된 비트 지도</Text>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : missing ? (
        <View style={styles.center}>
          <View style={styles.emptyMark}>
            <Ionicons name="search-outline" size={22} color={colors.inkSoft} />
          </View>
          <Text style={styles.emptyTitle}>공유 링크를 찾을 수 없어요</Text>
          <Text style={styles.emptyBody}>주소가 잘못됐거나, 공유한 사람이 링크를 폐기했어요.</Text>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.emptyButton}>
            <Text style={styles.emptyButtonText}>돌아가기</Text>
          </Pressable>
        </View>
      ) : error && !collection ? (
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>불러오지 못했어요</Text>
          <Text style={styles.emptyBody}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.emptyButton}>
            <Text style={styles.emptyButtonText}>다시 시도</Text>
          </Pressable>
        </View>
      ) : collection ? (
        <>
          <FlatList
            data={collection.items}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 150 }]}
            ItemSeparatorComponent={() => <View style={styles.separator} />}
            ListHeaderComponent={
              <View style={styles.hero}>
                <Text style={styles.eyebrow}>친구가 보낸 비트 지도</Text>
                <Text style={styles.title}>{collection.title}</Text>
                <Text style={styles.meta}>
                  {[collection.region, `${collection.place_count}곳`].filter(Boolean).join(' · ')}
                  {collection.clone_count > 0 ? ` · ${collection.clone_count}번 담겼어요` : ''}
                </Text>
                {collection.description ? <Text style={styles.description}>{collection.description}</Text> : null}
                {imported ? (
                  <View style={styles.importedBox}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.mint} />
                    <Text style={styles.importedText}>
                      {imported.created > 0
                        ? `${imported.created}곳을 내 지도에 담았어요`
                        : '이미 내 지도에 모두 있어요'}
                      {imported.skipped > 0 ? ` (${imported.skipped}곳은 이미 있어요)` : ''}
                    </Text>
                  </View>
                ) : null}
                {error ? <Text style={styles.errorText}>{error}</Text> : null}
              </View>
            }
            renderItem={({ item }) => <SharedPlaceRow item={item} />}
            ListEmptyComponent={
              <Text style={styles.emptyBody}>공유된 장소가 아직 없어요.</Text>
            }
          />

          <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="통째로 내 지도에 담기"
              accessibilityState={{ disabled: cloning || Boolean(imported) || alreadyAll }}
              disabled={cloning || Boolean(imported) || alreadyAll || collection.items.length === 0}
              onPress={() => void clone()}
              style={[
                styles.cta,
                cloning || Boolean(imported) || alreadyAll ? styles.ctaDone : null,
              ]}
            >
              <Text style={[styles.ctaText, cloning || Boolean(imported) || alreadyAll ? styles.ctaTextDone : null]}>
                {cloning
                  ? '비트에 담는 중…'
                  : imported || alreadyAll
                    ? '담았어요'
                    : `비트에 통째로 내 지도에 담기 (${collection.place_count}곳)`}
              </Text>
            </Pressable>
            <Text style={styles.footerHint}>이미 내 지도에 있는 곳은 건너뛰고, 앱을 설치하지 않아도 바로 담겨요.</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

function SharedPlaceRow({ item }: { item: SharedCollectionPlace }) {
  const menus = item.menus
    .slice(0, 2)
    .map((menu) => (menu.price == null ? menu.name : `${menu.name} ${menu.price.toLocaleString('ko-KR')}원`))
    .join(' · ');
  return (
    <View style={styles.row}>
      <View style={styles.rowEmoji}>
        <Ionicons name={categoryIcon(item.category)} size={15} color={colors.inkSoft} />
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.rowName} numberOfLines={1}>
            {item.name}
          </Text>
          {item.already_saved ? <Text style={styles.savedBadge}>담김</Text> : null}
        </View>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {[item.region ?? '지역 미지정', item.category].join(' · ')}
        </Text>
        {menus ? (
          <Text style={styles.rowMenus} numberOfLines={1}>
            {menus}
          </Text>
        ) : null}
        {item.note ? (
          <Text style={styles.rowNote} numberOfLines={2}>
            {item.note}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { ...typography.subtitle, color: colors.inkSoft },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  emptyMark: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { ...typography.title, color: colors.ink, textAlign: 'center' },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 20 },
  emptyButton: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  emptyButtonText: { ...typography.small, color: colors.white, fontWeight: '700' },
  list: { padding: spacing.lg, paddingTop: spacing.sm },
  hero: { gap: 4, paddingBottom: spacing.md },
  eyebrow: { ...typography.micro, color: colors.accent },
  title: { ...typography.display, color: colors.ink },
  meta: { ...typography.small, color: colors.inkSoft },
  description: { ...typography.small, color: colors.inkSoft, lineHeight: 20, marginTop: 4 },
  importedBox: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.mintSoft,
  },
  importedText: { ...typography.micro, color: colors.mint, flex: 1 },
  errorText: { ...typography.micro, color: colors.danger, fontWeight: '400', marginTop: spacing.sm },
  separator: { height: 1, backgroundColor: colors.line },
  row: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.md },
  rowEmoji: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowName: { ...typography.subtitle, color: colors.ink, flex: 1 },
  savedBadge: {
    ...typography.micro,
    color: colors.mint,
    backgroundColor: colors.mintSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  rowMeta: { ...typography.small, color: colors.inkSoft },
  rowMenus: { ...typography.small, color: colors.inkSoft },
  rowNote: { ...typography.small, color: colors.inkFaint },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: 6,
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  cta: {
    paddingVertical: 16,
    borderRadius: radius.lg,
    backgroundColor: colors.coralDark,
    alignItems: 'center',
    shadowColor: '#EF5F4B',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 16,
    elevation: 5,
  },
  ctaDone: { backgroundColor: colors.surfaceMuted },
  ctaText: { ...typography.subtitle, color: colors.white, fontWeight: '800' },
  ctaTextDone: { color: colors.inkSoft },
  footerHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center' },
});
