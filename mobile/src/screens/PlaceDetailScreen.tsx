import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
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
import type { Category, MapFolder, MapFolderItem, Place, PlacePhoto, VisitVerdict } from '../api/types';
import { AISummaryCard } from '../components/AISummaryCard';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { LocationFixSheet } from '../components/LocationFixSheet';
import { PhotoMemoField } from '../components/PhotoMemoField';
import { PressableScale } from '../components/PressableScale';
import { categoryIcon } from '../components/PlaceCard';
import { SourcePostCard } from '../components/SourcePostCard';
import { TagEditor } from '../components/TagEditor';
import { colors, radius, spacing, typography } from '../theme';
import { PHOTO_DETAIL_WIDTH, leadPhotoCandidates } from '../utils/photos';
import { formatPrice } from '../utils/shareInput';
import { summaryToNote } from '../utils/aiSummary';
import { openRouteLink, routeLinksFor } from '../utils/mapLinks';
import { PhotoPickError, loadExpoImagePicker, pickPlacePhoto } from '../services/photoPicker';
import { confirmAction } from '../utils/confirmAction';
import { useAndroidBack } from '../hooks/useAndroidBack';

/** 원탭으로 바꿀 수 있는 6종 카테고리(핀맵 보완). */
const CATEGORIES: Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];

const VISIT_VERDICTS = [
  { value: 'love', label: '또 갈래요', icon: 'heart' },
  { value: 'ok', label: '괜찮아요', icon: 'thumbs-up' },
  { value: 'skip', label: '아쉬워요', icon: 'sad-outline' },
] as const;

export interface PlaceDetailScreenProps {
  api: ApiClient;
  place: Place;
  /** 원탭 추천 태그(서버 `GET /api/meta`의 `tags`). 없으면 직접 입력만. */
  tagVocabulary?: string[];
  onBack: () => void;
  onFoldersChanged?: () => void;
  onUpdated: (place: Place) => void;
  onDeleted: (id: string) => void;
}

export function PlaceDetailScreen({
  api,
  place,
  tagVocabulary = [],
  onBack,
  onFoldersChanged,
  onUpdated,
  onDeleted,
}: PlaceDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const [rating, setRating] = useState(place.rating);
  const wasVisited = place.visited ?? (place.status === 'visited');
  const [visited, setVisited] = useState(wasVisited);
  const [visitVerdict, setVisitVerdict] = useState<VisitVerdict | null>(place.visit_verdict ?? null);
  const [visitNote, setVisitNote] = useState(place.visit_note ?? '');
  const status = visited ? 'visited' : 'before';
  const visitDate = visited ? place.visited_at ?? null : null;
  const [note, setNote] = useState(place.note ?? '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [photos, setPhotos] = useState<PlacePhoto[]>(place.photos ?? []);
  // 대표 사진 후보(직접 올린 사진 → 게시물 썸네일 → 구글). 앞 사진이 깨지면 다음 후보로 넘어간다.
  const heroPhotos = leadPhotoCandidates(api.baseUrl, place.photos, place.source_photo_url, place.venue_photo_path, { width: PHOTO_DETAIL_WIDTH });
  const [heroSkipped, setHeroSkipped] = useState(0);
  const heroPhoto = heroPhotos[Math.min(heroSkipped, heroPhotos.length)] ?? null;
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categorySaving, setCategorySaving] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  // 자유 태그(Central Save): 상세에서 바로 추가·삭제하고 그때마다 저장한다.
  const [tags, setTags] = useState<string[]>(place.tags);
  const [tagSaving, setTagSaving] = useState(false);
  const [tagMessage, setTagMessage] = useState<string | null>(null);
  // 태그 연타: 저장 중에 누른 값도 버리지 않고 순서대로 서버에 보낸다.
  const tagBusyRef = useRef(false);
  const pendingTagsRef = useRef<string[] | null>(null);
  const lastSavedTagsRef = useRef<string[]>(place.tags);

  const [folderChoices, setFolderChoices] = useState<MapFolder<MapFolderItem>[] | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);

  async function openFolderChoices() {
    if (folderChoices) {
      setFolderChoices(null);
      return;
    }
    setFolderBusy(true);
    setFolderNotice(null);
    try {
      setFolderChoices((await api.listFolders()).items);
    } catch (error) {
      setFolderNotice(toUserMessage(error));
    } finally {
      setFolderBusy(false);
    }
  }

  async function addToFolder(folder: MapFolder<MapFolderItem>) {
    setFolderBusy(true);
    setFolderNotice(null);
    try {
      await api.addFolderPlaces(folder.id, { place_id: place.id });
      setFolderChoices(null);
      setFolderNotice(`${folder.title} 폴더에 담았어요`);
      onFoldersChanged?.();
    } catch (error) {
      setFolderNotice(toUserMessage(error));
    } finally {
      setFolderBusy(false);
    }
  }

  const dirty = rating !== place.rating || status !== place.status || note.trim() !== (place.note ?? '') ||
    visited !== wasVisited || visitDate !== (place.visited_at ?? null) ||
    visitVerdict !== (place.visit_verdict ?? null) || visitNote.trim() !== (place.visit_note ?? '');
  const summaryNote = summaryToNote(place.ai_summary);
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

  const save = useCallback(async (): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.updatePlace(place.id, {
        rating, status, note: note.trim() || null, visited,
        visit_verdict: visitVerdict, visit_note: visitNote.trim() || null,
      });
      setVisitVerdict(updated.visit_verdict ?? null);
      setVisitNote(updated.visit_note ?? '');
      onUpdated(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
      return true;
    } catch (error) {
      setMessage(toUserMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, note, onUpdated, place.id, rating, saving, status, visitNote, visitVerdict, visited]);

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

  /** AI 요약을 한줄 메모 칸으로 옮긴다(기록 저장을 누르면 서버에 반영). */
  const putSummaryInNote = useCallback(() => {
    if (!summaryNote) return;
    setNote(summaryNote);
    setMessage('AI 요약을 한줄 메모에 넣었어요. “기록 저장”을 누르면 저장돼요.');
  }, [summaryNote]);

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
        message: '고친 별점·상태·메모가 사라져요.',
        confirmLabel: '나가기',
        onConfirm: onBack,
      });
      return;
    }
    Alert.alert('저장하지 않고 나갈까요?', '고친 별점·상태·메모가 사라져요.', [
      { text: '계속 편집', style: 'cancel' },
      { text: '저장하고 나가기', onPress: () => void saveAndLeave() },
      { text: '그냥 나가기', style: 'destructive', onPress: onBack },
    ]);
  }, [dirty, onBack, saveAndLeave]);

  useAndroidBack(requestBack);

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
        <View style={styles.hero}>
          {heroPhoto ? (
            // 직접 올린 사진이 없을 때: 게시물 썸네일 → 서버가 확인해 둔 구글 매장 사진 순.
            <View style={styles.heroPhotoWrap}>
              <Image
                source={{ uri: heroPhoto.uri }}
                style={styles.heroPhoto}
                onError={() => setHeroSkipped((value) => value + 1)}
                accessibilityLabel={`${place.name} 매장 사진${heroPhoto.credit === 'google' ? '(출처: Google)' : ''}`}
              />
              {heroPhoto.credit === 'google' ? <Text style={styles.heroPhotoCredit}>Google</Text> : null}
            </View>
          ) : (
            <View style={styles.categoryMark}>
              <Ionicons name={categoryIcon(place.category)} size={20} color={colors.inkSoft} />
            </View>
          )}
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
              <Text style={styles.meta} numberOfLines={1}>
                {[place.region, place.station].filter(Boolean).join(' · ') || '지역 정보 없음'}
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

        {place.summary ? <Text style={styles.summary}>{place.summary}</Text> : null}

        <AISummaryCard
          summary={place.ai_summary}
          onSaveAsNote={summaryNote ? putSummaryInNote : undefined}
          noteSaved={Boolean(summaryNote) && note === summaryNote}
        />

        <View style={styles.card}>
          <View style={styles.locationHead}>
            <Text style={styles.sectionTitle}>태그</Text>
            {tagSaving ? <ActivityIndicator size="small" color={colors.inkFaint} /> : null}
          </View>
          <TagEditor
            vocabulary={tagVocabulary}
            selected={tags}
            onChange={(next) => void saveTags(next)}
            hint={tagMessage ?? '탭하면 바로 저장돼요 · 사전에 없는 말도 그대로 담겨요'}
          />
        </View>

        {/* 저장할 때 보던 원본 게시물로 바로 돌아가는 카드. 링크가 없으면 조용히 알린다. */}
        <SourcePostCard url={place.source_url} platform={place.source_platform} />
        {place.source_url ? null : (
          <Text style={styles.noSource}>직접 추가한 장소라 원본 게시물 링크가 없어요</Text>
        )}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>내 기록</Text>
          <PhotoMemoField
            photos={photos}
            baseUrl={api.baseUrl}
            note={note}
            onChangeNote={setNote}
            showNote={false}
            onAdd={() => void addPhoto()}
            onRemoveSaved={removePhoto}
            picking={photoBusy}
            hint={photoMessage ?? '왜 저장했는지 사진과 한 줄로 남겨 두면 목록에서 바로 기억나요.'}
          />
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
          <PressableScale
            accessibilityRole="button"
            accessibilityState={{ selected: visited, disabled: saving }}
            disabled={saving}
            onPress={() => {
              setVisited(!visited);
              if (visited) {
                setVisitVerdict(null);
                setVisitNote('');
              }
            }}
            style={[styles.statusChip, visited ? styles.statusChipOn : null]}
          >
            <Text style={[styles.statusText, visited ? styles.statusTextOn : null]}>다녀왔어요 ✅</Text>
          </PressableScale>
          {visited ? (
            <>
              <View style={styles.statusRow}>
                {VISIT_VERDICTS.map(({ value, label, icon }) => {
                  const selected = visitVerdict === value;
                  return (
                    <PressableScale
                      key={value}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: saving }}
                      disabled={saving}
                      onPress={() => setVisitVerdict(selected ? null : value)}
                      style={[styles.statusChip, selected ? styles.statusChipOn : null]}
                    >
                      <Ionicons name={icon} size={15} color={selected ? colors.mint : colors.inkSoft} />
                      <Text style={[styles.statusText, selected ? styles.statusTextOn : null]}>{label}</Text>
                    </PressableScale>
                  );
                })}
              </View>
              <Field label="한줄평" value={visitNote} onChangeText={setVisitNote}
                placeholder="커피가 좋았어요" maxLength={120} editable={!saving} />
            </>
          ) : null}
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

        <View style={styles.card}>
          <Button label={folderChoices ? '폴더 목록 접기' : '폴더에 담기'} icon="folder-open-outline"
            disabled={folderBusy} onPress={() => void openFolderChoices()} />
          {folderChoices?.length === 0 ? (
            <Text style={styles.statusText}>홈의 더보기에서 폴더를 먼저 만들어 주세요.</Text>
          ) : null}
          {folderChoices?.map((folder) => {
            const included = folder.place_ids.includes(place.id);
            return (
              <Button key={folder.id} label={`${folder.emoji ?? '📁'} ${folder.title}${included ? ' · 담김' : ''}`}
                disabled={folderBusy || included} onPress={() => void addToFolder(folder)} />
            );
          })}
          {folderNotice ? <Text accessibilityLiveRegion="polite" style={styles.statusText}>{folderNotice}</Text> : null}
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
          <View style={styles.locationHead}>
            <Text style={styles.sectionTitle}>위치</Text>
            <PressableScale hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="위치 수정"
              onPress={() => setLocationOpen(true)}
              style={styles.fixButton}
            >
              <Ionicons name="create-outline" size={14} color={colors.ink} />
              <Text style={styles.fixText}>위치 수정</Text>
            </PressableScale>
          </View>
          <Text style={styles.address}>{place.address ?? '주소 없음'}</Text>
          <Text style={styles.coord}>
            {place.has_coords ? `${place.coord_label} (${place.coord_accuracy ?? 'approx'})` : '좌표 없음 · 목록에서만 보여요'}
          </Text>
          {!place.has_coords ? (
            <Text style={styles.fixHint}>검색으로 다시 찾거나 지도에서 직접 찍으면 바로 지도에 보여요.</Text>
          ) : null}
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

      </ScrollView>

      <LocationFixSheet
        visible={locationOpen}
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
  heroPhoto: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.surface },
  heroPhotoWrap: { width: 44, height: 44 },
  heroPhotoCredit: {
    ...typography.micro,
    position: 'absolute',
    right: 1,
    bottom: 1,
    paddingHorizontal: 3,
    borderRadius: 4,
    overflow: 'hidden',
    color: colors.inkSoft,
    backgroundColor: colors.card,
    fontSize: 8,
    lineHeight: 11,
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
  fixButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    minHeight: 32,
  },
  fixText: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  fixHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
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
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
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
  noSource: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', paddingHorizontal: 2 },
});
