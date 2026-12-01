import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Place } from '../api/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { PressableScale } from '../components/PressableScale';
import { categoryIcon } from '../components/PlaceCard';
import { colors, radius, spacing, typography } from '../theme';
import { sourcePlatformIcon, sourcePlatformLabel } from '../components/SourceBadge';
import { formatPrice } from '../utils/shareInput';
import { openRouteLink, routeLinksFor } from '../utils/mapLinks';

export interface PlaceDetailScreenProps {
  api: ApiClient;
  place: Place;
  onBack: () => void;
  onUpdated: (place: Place) => void;
  onDeleted: (id: string) => void;
}

export function PlaceDetailScreen({ api, place, onBack, onUpdated, onDeleted }: PlaceDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const [rating, setRating] = useState(place.rating);
  const [status, setStatus] = useState(place.status);
  const [note, setNote] = useState(place.note ?? '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const dirty = rating !== place.rating || status !== place.status || note !== (place.note ?? '');
  // 서버가 준 길찾기 링크를 우선 쓰고, 없으면 좌표·이름으로 만든다(랭킹 카드 등).
  const routeLinks = place.route_links ?? routeLinksFor(place);

  /** 길찾기: 앱이 있으면 앱, 없으면 웹 지도로 연다. 클릭은 익명 카운터로만 기록한다. */
  const openRoute = useCallback(
    async (provider: 'kakao' | 'naver') => {
      const link = routeLinks?.[provider];
      if (!link) return;
      try {
        await openRouteLink(link, {
          canOpenURL: (url) => Linking.canOpenURL(url),
          openURL: (url) => Linking.openURL(url),
        });
        void api.trackOutbound(place.id, provider === 'kakao' ? 'kakao_route' : 'naver_route').catch(() => undefined);
      } catch {
        setMessage('지도 앱을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
    },
    [api, place.id, routeLinks],
  );

  /** 제휴 예약 링크. 열기 전에 익명 클릭 카운터만 남긴다(개인 식별자 없음). */
  const openAffiliate = useCallback(() => {
    const url = place.affiliate?.url;
    if (!url) return;
    void api.trackOutbound(place.id, 'affiliate_booking').catch(() => undefined);
    void Linking.openURL(url).catch(() => setMessage('링크를 열지 못했어요.'));
  }, [api, place.affiliate, place.id]);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.updatePlace(place.id, { rating, status, note: note.trim() || null });
      onUpdated(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (error) {
      setMessage(toUserMessage(error));
    } finally {
      setSaving(false);
    }
  }, [api, note, onUpdated, place.id, rating, saving, status]);

  const confirmDelete = useCallback(() => {
    Alert.alert('장소를 지울까요?', `${place.name} 을(를) 내 지도에서 지웁니다.`, [
      { text: '취소', style: 'cancel' },
      {
        text: '지우기',
        style: 'destructive',
        onPress: () => {
          setDeleting(true);
          api
            .deletePlace(place.id)
            .then(() => onDeleted(place.id))
            .catch((error: unknown) => setMessage(toUserMessage(error)))
            .finally(() => setDeleting(false));
        },
      },
    ]);
  }, [api, onDeleted, place.id, place.name]);

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={styles.back}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {place.name}
        </Text>
        <PressableScale accessibilityRole="button" accessibilityLabel="삭제" onPress={confirmDelete} style={styles.back}>
          {deleting ? <ActivityIndicator size="small" color={colors.danger} /> : <Ionicons name="trash-outline" size={19} color={colors.danger} />}
        </PressableScale>
      </View>

      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 110 }]}>
        <View style={styles.hero}>
          <View style={styles.categoryMark}>
            <Ionicons name={categoryIcon(place.category)} size={20} color={colors.inkSoft} />
          </View>
          <View style={styles.heroText}>
            <Text style={styles.name}>{place.name}</Text>
            <Text style={styles.meta}>
              {[place.category, place.region, place.station].filter(Boolean).join(' · ') || '분류 없음'}
            </Text>
          </View>
          {place.is_sample ? <Text style={styles.sample}>샘플</Text> : null}
        </View>

        {place.summary ? <Text style={styles.summary}>{place.summary}</Text> : null}

        <View style={styles.tagRow}>
          {place.tags.map((tag) => (
            <Text key={tag} style={styles.tag}>
              {tag}
            </Text>
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>내 기록</Text>
          <View style={styles.stars}>
            {[1, 2, 3, 4, 5].map((value) => (
              <PressableScale
                key={value}
                accessibilityRole="button"
                accessibilityLabel={`별점 ${value}`}
                onPress={() => setRating(rating === value ? 0 : value)}
                hitSlop={{ top: 8, bottom: 8 }}
              >
                <Ionicons
                  name={value <= rating ? 'star' : 'star-outline'}
                  size={26}
                  color={value <= rating ? colors.warn : colors.inkFaint}
                />
              </PressableScale>
            ))}
            <Text style={styles.ratingHint}>{rating > 0 ? `${rating}점` : '아직 평가 전'}</Text>
          </View>
          <View style={styles.statusRow}>
            {(['before', 'visited'] as const).map((value) => {
              const on = status === value;
              return (
                <PressableScale
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setStatus(value)}
                  style={[styles.statusChip, on ? styles.statusChipOn : null]}
                >
                  <Text style={[styles.statusText, on ? styles.statusTextOn : null]}>
                    {value === 'before' ? '가고 싶은 곳' : '다녀온 곳'}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
          <Field
            label="한줄 메모"
            value={note}
            onChangeText={setNote}
            placeholder="주말엔 웨이팅 길어요"
            multiline
            maxLength={200}
          />
          {message ? <Text style={styles.error}>{message}</Text> : null}
          <Button
            label={saved ? '저장됨' : '기록 저장'}
            onPress={() => void save()}
            loading={saving}
            disabled={!dirty || saving}
            size="sm"
            icon={saved ? 'checkmark' : null}
          />
        </View>

        {place.menus.length > 0 ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>대표 메뉴</Text>
            {place.menus.map((menu, index) => (
              <View key={`${menu.name}-${index}`} style={styles.menuRow}>
                <Text style={styles.menuName}>{menu.name}</Text>
                <Text style={styles.menuPrice}>{formatPrice(menu.price)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>위치</Text>
          <Text style={styles.address}>{place.address ?? '주소 없음'}</Text>
          <Text style={styles.coord}>
            {place.has_coords ? `${place.coord_label} (${place.coord_accuracy ?? 'approx'})` : '좌표 없음 · 목록에서만 보여요'}
          </Text>
        </View>

        {routeLinks ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>길찾기</Text>
            <View style={styles.routeRow}>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="카카오맵 길찾기"
                onPress={() => void openRoute('kakao')}
                style={({ pressed }) => [styles.routeButton, pressed ? styles.routePressed : null]}
              >
                <Ionicons name="map-outline" size={15} color={colors.ink} />
                <Text style={styles.routeText}>카카오맵 길찾기</Text>
              </Pressable>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="네이버지도 길찾기"
                onPress={() => void openRoute('naver')}
                style={({ pressed }) => [styles.routeButton, pressed ? styles.routePressed : null]}
              >
                <Ionicons name="navigate-outline" size={15} color={colors.ink} />
                <Text style={styles.routeText}>네이버지도 길찾기</Text>
              </Pressable>
            </View>
            <Text style={styles.routeHint}>앱이 없으면 웹 지도로 열려요</Text>
          </View>
        ) : null}

        {place.affiliate ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`${place.affiliate.provider_label} 제휴 링크 열기`}
            onPress={openAffiliate}
            style={({ pressed }) => [styles.affiliateRow, pressed ? styles.routePressed : null]}
          >
            <Text style={styles.affiliateText}>{place.affiliate.label}</Text>
            <Text style={styles.affiliateBadge}>{place.affiliate.disclosure}</Text>
            <Ionicons name="open-outline" size={14} color={colors.inkFaint} />
          </Pressable>
        ) : null}

        {place.source_url ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openURL(place.source_url as string).catch(() => undefined)}
            style={styles.sourceRow}
          >
            <Ionicons name={sourcePlatformIcon(place.source_platform)} size={15} color={colors.accent} />
            <Text style={styles.sourceText} numberOfLines={1}>
              {sourcePlatformLabel(place.source_platform)
                ? `${sourcePlatformLabel(place.source_platform)} 원본 열기`
                : '원본 링크 열기'}
            </Text>
            <Ionicons name="open-outline" size={14} color={colors.inkFaint} />
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  back: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  headerTitle: { ...typography.subtitle, color: colors.ink, flex: 1, textAlign: 'center' },
  body: { padding: spacing.lg, gap: spacing.md },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  categoryMark: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: { flex: 1, gap: 2 },
  name: { ...typography.title, color: colors.ink },
  meta: { ...typography.small, color: colors.inkSoft },
  sample: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  summary: { ...typography.body, color: colors.inkSoft, lineHeight: 22 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  tag: {
    ...typography.micro,
    color: colors.accentDark,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.sm,
    overflow: 'hidden',
    fontWeight: '600',
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.screen,
    gap: spacing.md,
  },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  stars: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ratingHint: { ...typography.micro, color: colors.inkFaint, marginLeft: 4, fontWeight: '400' },
  statusRow: { flexDirection: 'row', gap: 6 },
  statusChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  statusChipOn: { backgroundColor: colors.mintSoft },
  statusText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  statusTextOn: { color: colors.mint },
  error: { ...typography.micro, color: colors.danger },
  menuRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  menuName: { ...typography.body, color: colors.ink, flex: 1 },
  menuPrice: { ...typography.small, color: colors.inkSoft },
  address: { ...typography.body, color: colors.ink },
  coord: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  routeRow: { flexDirection: 'row', gap: spacing.sm },
  routeButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  routePressed: { opacity: 0.8 },
  routeText: { ...typography.small, color: colors.ink, fontWeight: '600' },
  routeHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center' },
  affiliateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  affiliateText: { ...typography.small, color: colors.ink, fontWeight: '600', flex: 1 },
  affiliateBadge: {
    ...typography.micro,
    color: colors.warn,
    backgroundColor: colors.warnSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: spacing.sm },
  sourceText: { ...typography.small, color: colors.inkSoft, flex: 1 },
});
