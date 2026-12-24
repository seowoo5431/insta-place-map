import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { ApiError, toUserMessage, type ApiClient } from '../api/client';
import type { PlaceShare } from '../api/types';
import { AppImage } from '../components/AppImage';
import { Button } from '../components/Button';
import { ErrorNotice } from '../components/ErrorNotice';
import { BlockLoading } from '../components/LoadingBlock';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { radius, spacing, typography } from '../theme';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PHOTO_DETAIL_WIDTH, photoUri } from '../utils/photos';

/**
 * 공유된 장소 하나(`pinmap://p/{slug}`, `https://…/p/{slug}`) 화면.
 *
 * 공유 링크로 앱을 처음 연 사람이 "땅콩에서 열기"를 눌렀을 때 엉뚱한 화면에 머물던 문제(QA 2026-12-06)를
 * 고친다. 서버가 주는 공개 정보(이름·주소·카테고리·요약·태그·메뉴·사진)만 보여 주고,
 * 마음에 들면 내 지도에 담는다. 메모·별점·방문 기록은 공유자가 켰을 때만 값이 온다.
 */
interface Props {
  api: ApiClient;
  slug: string;
  onClose: () => void;
  onImported: (placeId: string | null) => void;
}

export function SharedPlaceScreen({ api, slug, onClose, onImported }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [share, setShare] = useState<PlaceShare | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const pending = useRef(false);

  // 안드로이드 뒤로가기: 앱을 닫지 않고 지도로 돌아간다(다른 공유 화면과 같은 동작, 4차 점검 #5).
  useAndroidBack(onClose);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setMissing(false);
    void api.getSharedPlace(slug)
      .then((data) => {
        if (active) setShare(data);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) setMissing(true);
        else setLoadError(toUserMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [api, slug]);

  const save = async () => {
    if (!share || saving || savedId || pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const place = await api.createPlace({
        name: share.name,
        region: share.region,
        address: share.address,
        category: share.category,
        menus: share.menus,
        summary: share.summary,
        tags: share.tags,
        lat: share.lat,
        lng: share.lng,
        coord_accuracy: share.has_coords ? 'approx' : null,
        source_url: share.share_url,
        source_text: null,
        note: null,
      });
      hapticLight('success');
      setSavedId(place.id);
      onImported(place.id);
    } catch (error) {
      setSaveError(toUserMessage(error));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const photos = share?.photo_ids ?? [];

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}> 
      <View style={styles.header}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="닫기"
          onPress={onClose}
          hitSlop={6}
          style={styles.closeButton}
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <Text style={styles.headerTitle} kind="display" numberOfLines={1}>공유된 장소</Text>
        <View style={styles.closeButton} />
      </View>

      {loading ? (
        <BlockLoading label="공유된 장소를 불러오는 중이에요" />
      ) : missing ? (
        <View style={styles.center}>
          <Ionicons name="link-outline" size={24} color={colors.inkFaint} />
          <Text style={styles.stateTitle}>공유가 끝난 링크예요</Text>
          <Text style={styles.stateBody}>공유한 사람이 링크를 닫았어요. 땅콩에서 다른 장소를 찾아보세요.</Text>
        </View>
      ) : loadError ? (
        <View style={styles.center}>
          <ErrorNotice message={loadError} />
        </View>
      ) : share ? (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
          {photos.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>
              {photos.map((id) => (
                <AppImage
                  key={id}
                  uri={photoUri(api.baseUrl, { url: `/api/photos/${id}` }, { width: PHOTO_DETAIL_WIDTH })}
                  style={styles.photo}
                  tintSeed={id}
                  accessibilityLabel={`${share.name} 사진`}
                />
              ))}
            </ScrollView>
          ) : null}

          <View style={styles.card}>
            <Text style={styles.name}>{share.name}</Text>
            <Text style={styles.meta}>
              {[share.region, share.category].filter(Boolean).join(' · ')}
            </Text>
            {share.address ? <Text style={styles.address}>{share.address}</Text> : null}
            {share.summary ? <Text style={styles.summary}>{share.summary}</Text> : null}
            {share.note ? (
              <View style={styles.noteBox}>
                <Text style={styles.noteLabel}>공유한 사람의 메모</Text>
                <Text style={styles.noteText}>{share.note}</Text>
              </View>
            ) : null}
            {share.menus.length ? (
              <View style={styles.menuBox}>
                {share.menus.slice(0, 6).map((menu) => (
                  <View key={menu.name} style={styles.menuRow}>
                    <Text style={styles.menuName} numberOfLines={1}>{menu.name}</Text>
                    {menu.price ? (
                      <Text style={styles.menuPrice}>{`${menu.price.toLocaleString()}원`}</Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
            {share.tags.length ? (
              <View style={styles.tags}>
                {share.tags.slice(0, 8).map((tag) => (
                  <Text key={tag} style={styles.tag}>{`#${tag}`}</Text>
                ))}
              </View>
            ) : null}
            {share.coord_label ? <Text style={styles.coord}>{share.coord_label}</Text> : null}
          </View>

          {saveError ? <ErrorNotice message={saveError} /> : null}
          {savedId ? (
            <View style={styles.savedRow}>
              <Ionicons name="checkmark-circle" size={20} color={colors.mintDeep} />
              <Text style={styles.savedText}>내 지도에 담았어요</Text>
            </View>
          ) : (
            <Button
              label={saving ? '담는 중…' : '내 지도에 담기'}
              onPress={() => void save()}
              disabled={saving}
              loading={saving}
              icon="add"
            />
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

function makeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.bg },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    closeButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { ...typography.title, color: colors.ink, flex: 1, textAlign: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl, gap: spacing.sm },
    stateTitle: { ...typography.heading, color: colors.ink },
    stateBody: { ...typography.body, color: colors.inkSoft, textAlign: 'center' },
    content: { paddingHorizontal: spacing.md, gap: spacing.md },
    photos: { gap: spacing.sm, paddingVertical: spacing.sm },
    photo: { width: 220, height: 160, borderRadius: radius.card, borderCurve: 'continuous' },
    card: {
      backgroundColor: colors.card,
      borderRadius: radius.card, borderCurve: 'continuous',
      padding: spacing.md,
      gap: spacing.xs,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    name: { ...typography.title, color: colors.ink },
    meta: { ...typography.caption, color: colors.inkSoft },
    address: { ...typography.body, color: colors.inkSoft },
    summary: { ...typography.body, color: colors.ink },
    noteBox: {
      marginTop: spacing.sm,
      backgroundColor: colors.surface,
      borderRadius: radius.control, borderCurve: 'continuous',
      padding: spacing.sm,
      gap: 2,
    },
    noteLabel: { ...typography.caption, color: colors.inkFaint },
    noteText: { ...typography.body, color: colors.ink },
    menuBox: { marginTop: spacing.sm, gap: 2 },
    menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
    menuName: { ...typography.body, color: colors.ink, flex: 1 },
    menuPrice: { ...typography.body, color: colors.inkSoft },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
    tag: { ...typography.caption, color: colors.accentDark },
    coord: { ...typography.caption, color: colors.inkFaint, marginTop: spacing.sm },
    savedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingVertical: spacing.sm },
    savedText: { ...typography.body, color: colors.mintDeep },
  });
}
