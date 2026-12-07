import {  useCallback, useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { DiscoveryPlace, Place, ThemeDetailResponse } from '../api/types';
import { EmptyState } from '../components/EmptyState';
import { ErrorNotice } from '../components/ErrorNotice';
import { PressableScale } from '../components/PressableScale';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { hapticLight } from '../services/haptics';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/** 계절·큐레이션 테마 지도(#29). 테마에 맞는 내 저장 장소 + 공개 장소를 한 화면에. */
export function ThemeScreen({
  api,
  themeId,
  active = true,
  onClose,
  onSelectPlace,
  onSaved,
  onToast,
}: {
  api: ApiClient;
  themeId: string;
  active?: boolean;
  onClose: () => void;
  onSelectPlace: (place: Place) => void;
  onSaved?: () => void;
  onToast?: (message: string) => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<ThemeDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.themePlaces(themeId, 20);
      setData(result);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api, themeId]);

  useEffect(() => {
    void load();
  }, [load]);

  useAndroidBack(onClose, active);

  const save = useCallback(
    async (item: DiscoveryPlace) => {
      setSaving(item.id);
      try {
        const key = item.key ?? item.canonical_place_key;
        if (!key) {
          onToast?.('이곳은 앱에서 저장할 수 없어요.');
          return;
        }
        const result = await api.saveFromRanking(key);
        hapticLight('success');
        setData((current) =>
          current
            ? {
                ...current,
                items: current.items.map((place) =>
                  place.id === item.id ? { ...place, already_saved: true, my_place_id: result.place_id ?? null } : place,
                ),
              }
            : current,
        );
        onToast?.(result.created ? `${item.name}을 내 지도에 담았어요` : '이미 내 지도에 있어요');
        onSaved?.();
      } catch (err) {
        onToast?.(toUserMessage(err));
      } finally {
        setSaving(null);
      }
    },
    [api, onSaved, onToast],
  );

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel="뒤로" onPress={onClose} style={styles.iconButton}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={styles.title} kind="display" numberOfLines={1}>
            {data ? `${data.emoji} ${data.title}` : '테마'}
          </Text>
          {data ? <Text style={styles.subtitle} numberOfLines={1}>{data.subtitle}</Text> : null}
        </View>
        <View style={styles.iconButton} />
      </View>

      {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View> : null}

      {loading && !data ? (
        <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
      ) : !data || data.items.length === 0 ? (
        <EmptyState icon="map-outline" title="아직 이 테마에 맞는 곳이 없어요" body="장소를 더 저장하면 테마 지도가 채워져요." />
      ) : (
        <FlatList
          data={data.items}
          keyExtractor={(item) => `${item.source}:${item.id}`}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
          ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
          ListHeaderComponent={<Text style={styles.listHint}>내 저장 장소와 공개 추천을 함께 보여 드려요.</Text>}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`${item.name} ${item.already_saved ? '열기' : '보기'}`}
                onPress={() => {
                  // 내 지도에 있는 곳만 상세를 연다. 공개 추천은 담기를 눌러 내 것으로 만든 뒤 연다.
                  if (item.source === 'saved') onSelectPlace(item);
                  else void save(item);
                }}
                style={styles.rowText}
              >
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[item.region, item.category, item.reason].filter(Boolean).join(' · ')}
                </Text>
              </PressableScale>
              {item.already_saved ? (
                <View style={styles.savedBadge}><Text style={styles.savedBadgeText}>담김</Text></View>
              ) : (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name} 내 지도에 담기`}
                  accessibilityState={{ disabled: saving === item.id }}
                  disabled={saving === item.id}
                  onPress={() => void save(item)}
                  style={styles.saveButton}
                >
                  {saving === item.id ? (
                    <ActivityIndicator size="small" color={colors.onPrimary} />
                  ) : (
                    <>
                      <Ionicons name="add" size={15} color={colors.onPrimary} />
                      <Text style={styles.saveText}>담기</Text>
                    </>
                  )}
                </PressableScale>
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.screen, marginBottom: spacing.sm },
  headerText: { flex: 1, alignItems: 'center', gap: 1 },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  errorWrap: { paddingHorizontal: spacing.screen },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: spacing.screen, gap: spacing.sm },
  listHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '500', marginBottom: spacing.xs },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.card, borderRadius: radius.md, padding: spacing.md,
  },
  rowText: { flex: 1, gap: 2 },
  name: { ...typography.subtitle, color: colors.ink },
  meta: { ...typography.micro, color: colors.inkSoft, fontWeight: '500' },
  savedBadge: { backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  savedBadgeText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  saveButton: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.accent,
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minWidth: 64, justifyContent: 'center',
  },
  saveText: { ...typography.micro, color: colors.onPrimary, fontWeight: '800' },
});
