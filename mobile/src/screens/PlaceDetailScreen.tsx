import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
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
import type { Category, Place, PlacePhoto } from '../api/types';
import { Button } from '../components/Button';
import { FadeView } from '../components/FadeView';
import { Field } from '../components/Field';
import { LocationFixSheet } from '../components/LocationFixSheet';
import { PhotoMemoField } from '../components/PhotoMemoField';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { categoryIcon } from '../components/PlaceCard';
import { SourcePostCard } from '../components/SourcePostCard';
import { PublicPlaceSource, showOriginalPost } from '../components/PublicPlaceSource';
import { VenuePhoto } from '../components/VenuePhoto';
import { TagEditor } from '../components/TagEditor';
import { colors, radius, spacing, typography } from '../theme';
import { formatPrice, pricedVenueMenus } from '../utils/shareInput';
import { naverPlaceLink, openRouteLink, routeLinksFor } from '../utils/mapLinks';
import { openWithRouteProvider, rememberRouteProvider, type RouteProvider } from '../services/routePreference';
import { PhotoPickError, loadExpoImagePicker, pickPlacePhoto } from '../services/photoPicker';
import { confirmAction } from '../utils/confirmAction';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useConfirmedPlacePhone } from '../hooks/useConfirmedPlacePhone';
import { useVenueMenu } from '../hooks/useVenueMenu';

/** 원탭으로 바꿀 수 있는 6종 카테고리(핀맵 보완). */
const CATEGORIES: Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];

export interface PlaceDetailScreenProps {
  api: ApiClient;
  place: Place;
  active?: boolean;
  /** 원탭 추천 태그(서버 `GET /api/meta`의 `tags`). 없으면 직접 입력만. */
  tagVocabulary?: string[];
  onBack: () => void;
  onOpenPlaceFolders: () => void;
  onUpdated: (place: Place) => void;
  onDeleted: (id: string) => void;
}

export function PlaceDetailScreen({
  api,
  place,
  active = true,
  tagVocabulary = [],
  onBack,
  onOpenPlaceFolders,
  onUpdated,
  onDeleted,
}: PlaceDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const [rating, setRating] = useState(place.rating);
  const wasVisited = place.visited ?? (place.status === 'visited');
  const [visited, setVisited] = useState(wasVisited);
  const visitVerdict = place.visit_verdict ?? null;
  const [visitNote, setVisitNote] = useState(place.visit_note ?? '');
  const status = visited ? 'visited' : 'before';
  const [note, setNote] = useState(place.note ?? '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 1800);
    return () => clearTimeout(timer);
  }, [saved]);
  const [photos, setPhotos] = useState<PlacePhoto[]>(place.photos ?? []);
  const [photoBusy, setPhotoBusy] = useState(false);
  const phone = useConfirmedPlacePhone(api, place);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categorySaving, setCategorySaving] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [managementOpen, setManagementOpen] = useState(false);
  // 자유 태그(Central Save): 상세에서 바로 추가·삭제하고 그때마다 저장한다.
  const [tags, setTags] = useState<string[]>(place.tags);
  const [tagSaving, setTagSaving] = useState(false);
  const [tagMessage, setTagMessage] = useState<string | null>(null);
  // 태그 연타: 저장 중에 누른 값도 버리지 않고 순서대로 서버에 보낸다.
  const tagBusyRef = useRef(false);
  const pendingTagsRef = useRef<string[] | null>(null);
  const lastSavedTagsRef = useRef<string[]>(place.tags);

  const dirty = status !== place.status || visited !== wasVisited || note.trim() !== (place.note ?? '') ||
    (visited && (rating !== place.rating || visitNote.trim() !== (place.visit_note ?? '')));
  const venueMenu = useVenueMenu(api, place, undefined, active);
  const food = ['맛집', '카페', '술집'].includes(place.category);
  const menus = pricedVenueMenus(venueMenu?.menus ?? place.menus);
  // 서버가 준 길찾기 링크를 우선 쓰고, 없으면 좌표·이름으로 만든다(랭킹 카드 등).
  const routeLinks = place.route_links ?? routeLinksFor(place);

  /** 길찾기: 앱이 있으면 앱, 없으면 웹 지도로 연다. 클릭은 익명 카운터로만 기록한다. */
  const openRoute = useCallback(
    async (provider: RouteProvider) => {
      const link = routeLinks?.[provider];
      if (!link) return;
      try {
        await openRouteLink(link, {
          canOpenURL: (url) => Linking.canOpenURL(url),
          openURL: (url) => Linking.openURL(url),
        });
        void rememberRouteProvider(provider);
        void api.trackOutbound(place.id, provider === 'kakao' ? 'kakao_route' : 'naver_route').catch(() => undefined);
      } catch {
        Alert.alert('길찾기를 열지 못했어요', '잠시 뒤 다시 시도해 주세요.');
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

  const save = useCallback(async (): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    setSaved(false);
    setMessage(null);
    try {
      const updated = await api.updatePlace(place.id, {
        rating: visited ? rating : wasVisited ? 0 : place.rating, status, note: note.trim() || null, visited,
        visit_verdict: visited ? visitVerdict : null, visit_note: visited ? visitNote.trim() || null : null,
      });
      setRating(updated.rating);
      setVisitNote(updated.visit_note ?? '');
      onUpdated(updated);
      hapticLight('success');
      setSaved(true);
      return true;
    } catch (error) {
      setMessage(toUserMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, note, onUpdated, place.id, place.rating, rating, saving, status, visitNote, visitVerdict, visited, wasVisited]);

  /** 저장하고 바로 나가기(뒤로 가기 확인창의 '저장하고 나가기'). */
  const saveAndLeave = useCallback(async () => {
    const ok = await save();
    if (ok) onBack();
  }, [onBack, save]);

  /** 카테고리 칩을 누르면 6종 중 하나로 바로 바꾼다(저장 즉시 서버 반영). */
  const changeCategory = useCallback(
    async (next: Category) => {
      if (categorySaving) return;
      setCategoryOpen(false);
      if (next === place.category) return;
      setCategorySaving(true);
      setMessage(null);
      try {
        const updated = await api.updatePlace(place.id, { category: next });
        onUpdated(updated);
      } catch (error) {
        setMessage(toUserMessage(error));
      } finally {
        setCategorySaving(false);
      }
    },
    [api, categorySaving, onUpdated, place.category, place.id],
  );

  /**
   * 태그를 바꾸면 바로 저장한다(실패하면 마지막으로 저장된 값으로 되돌린다).
   *
   * 저장이 끝나기 전에 또 누르면 예전에는 두 번째 탭을 버렸다. 지금은 마지막으로 고른
   * 값을 `pendingTagsRef` 에 두고 저장이 끝난 뒤 이어서 보낸다(느린 네트워크에서도 탭이 사라지지 않는다).
   */
  const flushTags = useCallback(async () => {
    if (tagBusyRef.current) return;
    tagBusyRef.current = true;
    setTagSaving(true);
    setTagMessage(null);
    try {
      while (pendingTagsRef.current) {
        const target = pendingTagsRef.current;
        pendingTagsRef.current = null;
        try {
          const updated = await api.updatePlace(place.id, { tags: target });
          lastSavedTagsRef.current = updated.tags;
          // 그사이 또 고쳤으면 응답으로 덮어쓰지 않는다(뒤에 보낼 값이 이긴다).
          if (!pendingTagsRef.current) setTags(updated.tags);
          onUpdated(updated);
        } catch (error) {
          pendingTagsRef.current = null;
          setTags(lastSavedTagsRef.current);
          setTagMessage(toUserMessage(error));
          return;
        }
      }
    } finally {
      tagBusyRef.current = false;
      setTagSaving(false);
    }
  }, [api, onUpdated, place.id]);

  const saveTags = useCallback(
    (next: string[]) => {
      setTags(next);
      setTagMessage(null);
      pendingTagsRef.current = next;
      void flushTags();
    },
    [flushTags],
  );

  /** 음식·분위기 사진 한 장을 골라 바로 올린다. */
  const addPhoto = useCallback(async () => {
    if (photoBusy) return;
    setPhotoBusy(true);
    setPhotoMessage(null);
    try {
      const picked = await pickPlacePhoto(loadExpoImagePicker());
      if (!picked) return;
      const result = await api.addPlacePhoto(place.id, {
        data_base64: picked.base64,
        mime: picked.mime,
        width: picked.width,
        height: picked.height,
      });
      setPhotos(result.photos);
      onUpdated({ ...place, photos: result.photos, photo_count: result.photo_count });
    } catch (error) {
      setPhotoMessage(error instanceof PhotoPickError ? error.message : toUserMessage(error));
    } finally {
      setPhotoBusy(false);
    }
  }, [api, onUpdated, photoBusy, place]);

  const deletePhoto = useCallback(
    async (photo: PlacePhoto) => {
      if (photoBusy) return;
      setPhotoBusy(true);
      setPhotoMessage(null);
      try {
        const result = await api.deletePlacePhoto(place.id, photo.id);
        setPhotos(result.photos);
        onUpdated({ ...place, photos: result.photos, photo_count: result.photo_count });
      } catch (error) {
        setPhotoMessage(toUserMessage(error));
      } finally {
        setPhotoBusy(false);
      }
    },
    [api, onUpdated, photoBusy, place],
  );

  /** 사진 ✕ 는 오터치가 잦은 22px 버튼이라, 서버에서 지우기 전에 항상 한 번 확인한다. */
  const removePhoto = useCallback(
    (photo: PlacePhoto) => {
      if (photoBusy) return;
      confirmAction({
        title: '이 사진을 지울까요?',
        message: '내 지도에서 바로 지워지고 되돌릴 수 없어요. 다시 보여 주려면 사진을 새로 올려야 해요.',
        confirmLabel: '지우기',
        onConfirm: () => void deletePhoto(photo),
      });
    },
    [deletePhoto, photoBusy],
  );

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

  /**
   * 뒤로 가기: 고친 값이 있으면 조용히 버리지 않는다(저장·버리기·계속 편집).
   * 헤더 '뒤로'와 안드로이드 기기 뒤로가기가 같은 길을 쓴다.
   */
  const requestBack = useCallback(() => {
    if (!dirty) {
      onBack();
      return;
    }
    if (Platform.OS === 'web') {
      // 웹 미리보기에는 3버튼 Alert 이 없어 브라우저 확인창으로 같은 뜻을 전한다.
      confirmAction({
        title: '저장하지 않고 나갈까요?',
        message: '저장하지 않은 기록이 사라져요.',
        confirmLabel: '나가기',
        onConfirm: onBack,
      });
      return;
    }
    Alert.alert('저장하지 않고 나갈까요?', '저장하지 않은 기록이 사라져요.', [
      { text: '계속 편집', style: 'cancel' },
      { text: '저장하고 나가기', onPress: () => void saveAndLeave() },
      { text: '그냥 나가기', style: 'destructive', onPress: onBack },
    ]);
  }, [dirty, onBack, saveAndLeave]);

  useAndroidBack(requestBack, active);

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="뒤로" onPress={requestBack} style={styles.back}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {place.name}
        </Text>
        <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="삭제" onPress={confirmDelete} style={styles.back}>
          {deleting ? <ActivityIndicator size="small" color={colors.danger} /> : <Ionicons name="trash-outline" size={19} color={colors.danger} />}
        </PressableScale>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 110 }]}>
        {place.address && !place.is_sample ? (
          <VenuePhoto key={JSON.stringify([place.name, place.address])} api={api} placeId={place.id} />
        ) : null}
        <View style={styles.hero}>
          <View style={styles.categoryMark}>
            <Ionicons name={categoryIcon(place.category)} size={20} color={colors.inkSoft} />
          </View>
          <View style={styles.heroText}>
            <Text style={styles.name}>{place.name}</Text>
            {/* 카테고리 칩: 누르면 6종 중 하나로 바로 바꾼다(핀맵 리뷰 보완). */}
            <View style={styles.metaRow}>
              <PressableScale hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`카테고리 ${place.category}, 눌러서 바꾸기`}
                accessibilityState={{ expanded: categoryOpen }}
                onPress={() => setCategoryOpen((open) => !open)}
                style={styles.categoryChip}
              >
                <Ionicons name={categoryIcon(place.category)} size={12} color={colors.inkSoft} />
                <Text style={styles.categoryChipText}>{place.category}</Text>
                {categorySaving ? (
                  <ActivityIndicator size="small" color={colors.inkFaint} />
                ) : (
                  <Ionicons name={categoryOpen ? 'chevron-up' : 'chevron-down'} size={11} color={colors.inkFaint} />
                )}
              </PressableScale>
              <Text style={styles.meta} numberOfLines={2}>
                {place.address || [place.region, place.station].filter(Boolean).join(' · ') || '주소 정보 없음'}
              </Text>
            </View>
          </View>
          {place.is_sample ? <Text style={styles.sample}>샘플</Text> : null}
        </View>

        {categoryOpen ? (
          <View style={styles.categoryPicker} accessibilityLabel="카테고리 고르기">
            {CATEGORIES.map((item) => {
              const on = item === place.category;
              return (
                <PressableScale hitSlop={{ top: 4, bottom: 4 }}
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => void changeCategory(item)}
                  style={[styles.categoryOption, on ? styles.categoryOptionOn : null]}
                >
                  <Ionicons name={categoryIcon(item)} size={13} color={on ? colors.onPrimary : colors.inkSoft} />
                  <Text style={[styles.categoryOptionText, on ? styles.categoryOptionTextOn : null]}>{item}</Text>
                </PressableScale>
              );
            })}
          </View>
        ) : null}

        <View style={styles.routeRow}>
            {routeLinks ? (
              <PressableScale accessibilityRole="button" onPress={() => void openWithRouteProvider(openRoute)}
                containerStyle={styles.routeSlot} style={[styles.routeButton, styles.routePrimary]}>
                <Ionicons name="navigate-outline" size={18} color={colors.onPrimary} />
                <Text style={[styles.routeText, styles.routePrimaryText]}>길찾기</Text>
              </PressableScale>
            ) : null}
            {phone ? (
              <PressableScale accessibilityRole="link" accessibilityLabel={`${phone} 전화 걸기`}
                onPress={() => void Linking.openURL(`tel:${phone.replace(/[^+0-9]/g, '')}`).catch(() => {
                  Alert.alert('전화 앱을 열지 못했어요', phone);
                })}
                containerStyle={styles.routeSlot} style={styles.routeButton}
              >
                <Ionicons name="call-outline" size={17} color={colors.ink} />
                <Text style={styles.routeText}>전화</Text>
              </PressableScale>
            ) : null}
            <PressableScale accessibilityRole="link" accessibilityLabel={food ? '네이버에서 사진·메뉴 보기' : '네이버지도에서 매장 정보 보기'}
              onPress={() => void openRouteLink(naverPlaceLink(place, food ? 'menu' : 'home'), Linking).catch(() => {
                Alert.alert('네이버지도를 열지 못했어요');
              })}
              containerStyle={styles.routeSlot} style={styles.routeButton}>
              <Ionicons name="storefront-outline" size={17} color={colors.ink} />
              <Text style={styles.routeText}>{food ? '사진·메뉴' : '매장 정보'}</Text>
            </PressableScale>
          </View>

        <Button label="폴더에 담기" icon="folder-outline" variant="secondary" onPress={onOpenPlaceFolders} />

        <View style={styles.card}>
          <PhotoMemoField
            photos={photos}
            baseUrl={api.baseUrl}
            note={note}
            onChangeNote={setNote}
            showNote={false}
            largePhotos
            onAdd={() => void addPhoto()}
            onRemoveSaved={removePhoto}
            picking={photoBusy}
            hint={photoMessage}
          />
        </View>

        {menus.length > 0 ? (
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{venueMenu || place.menu_source ? '메뉴' : '저장된 메뉴'}</Text>
            {menus.map((menu, index) => (
              <View key={`${menu.name}-${index}`} style={styles.menuRow}>
                <Text style={styles.menuName}>{menu.name}</Text>
                <Text style={styles.menuPrice}>{formatPrice(menu.price)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {place.has_coords && place.coord_accuracy === 'approx' ? (
          <Text style={styles.coord}>지도에서 대략적인 위치를 보여줘요.</Text>
        ) : null}

        <PublicPlaceSource url={place.source_url} />
        {place.source_url && showOriginalPost(place.source_url, place.source_platform)
          ? <SourcePostCard url={place.source_url} platform={place.source_platform} /> : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>내 기록</Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityState={{ selected: visited, disabled: saving }}
            disabled={saving}
            onPress={() => setVisited((current) => !current)}
            style={[styles.statusChip, visited ? styles.statusChipOn : null]}
          >
            <Text style={[styles.statusText, visited ? styles.statusTextOn : null]}>{visited ? '다녀옴' : '다녀왔어요'}</Text>
          </PressableScale>
          {visited ? (
            <FadeView rise={3}>
              <View style={styles.stars}>
                {[1, 2, 3, 4, 5].map((value) => (
                  <PressableScale
                    key={value}
                    accessibilityRole="button"
                    accessibilityLabel={`별점 ${value}`}
                    accessibilityState={{ selected: value === rating, disabled: saving }}
                    disabled={saving}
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

              <Field label="한줄평" value={visitNote} onChangeText={setVisitNote}
                placeholder="방문한 느낌을 남겨보세요" maxLength={120} editable={!saving} />
            </FadeView>
          ) : null}
          <Field
            label="한줄 메모"
            value={note}
            onChangeText={setNote}
            placeholder="기억할 내용을 적어보세요"
            multiline
            maxLength={200}
          />
          {message ? (
            <FadeView rise={2} replayKey={message}>
              <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>
            </FadeView>
          ) : null}
          {saved && !dirty ? (
            <FadeView rise={2}>
              <Text accessibilityLiveRegion="polite" style={styles.savedFeedback}>내 기록에 반영했어요.</Text>
            </FadeView>
          ) : null}
          {dirty || saving ? <Button label="기록 저장" onPress={() => void save()}
            loading={saving} disabled={saving} size="sm" /> : null}
        </View>

        <View style={styles.card}>
          <PressableScale accessibilityRole="button" accessibilityState={{ expanded: managementOpen }}
            style={styles.locationHead} onPress={() => setManagementOpen((open) => !open)}>
            <Text style={styles.sectionTitle}>장소 관리</Text>
            <Ionicons name={managementOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.inkSoft} />
          </PressableScale>
          {managementOpen ? <>
            <Button label="위치 수정" icon="create-outline" variant="ghost" onPress={() => setLocationOpen(true)} />
            {routeLinks ? <Button label="길찾기 앱 변경" variant="ghost" onPress={() => void openWithRouteProvider(openRoute, true)} /> : null}
            <View style={styles.locationHead}>
              <Text style={styles.sectionTitle}>태그</Text>
              {tagSaving ? <ActivityIndicator size="small" color={colors.inkFaint} /> : null}
            </View>
            <TagEditor vocabulary={tagVocabulary} selected={tags}
              onChange={(next) => void saveTags(next)} hint={tagMessage ?? undefined} />
          </> : null}
        </View>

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

      </ScrollView>

      <LocationFixSheet
        visible={locationOpen}
        covered={!active}
        api={api}
        place={place}
        onClose={() => setLocationOpen(false)}
        onSaved={(updated) => {
          setLocationOpen(false);
          onUpdated(updated);
        }}
      />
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
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 24,
  },
  categoryChipText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  categoryPicker: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  categoryOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 36,
  },
  categoryOptionOn: { backgroundColor: colors.primary },
  categoryOptionText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  categoryOptionTextOn: { color: colors.onPrimary, fontWeight: '700' },
  locationHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sample: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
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
  statusChip: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  statusChipOn: { backgroundColor: colors.mintSoft },
  statusText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  statusTextOn: { color: colors.mint },
  error: { ...typography.micro, color: colors.danger },
  savedFeedback: { ...typography.small, color: colors.mintDeep },
  menuRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  menuName: { ...typography.body, color: colors.ink, flex: 1 },
  menuPrice: { ...typography.small, color: colors.inkSoft },
  coord: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  routeRow: { flexDirection: 'row', gap: spacing.sm },
  routeSlot: { flex: 1 },
  routeButton: {
    minHeight: 48,
    flexGrow: 1,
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
  routePrimary: { backgroundColor: colors.primary },
  routePrimaryText: { color: colors.onPrimary },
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
});
