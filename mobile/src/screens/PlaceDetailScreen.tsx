import {  useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Animated,
  Linking,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Category, Place, PlacePhoto, VisitVerdict } from '../api/types';
import { Button } from '../components/Button';
import { FadeView } from '../components/FadeView';
import { Field } from '../components/Field';
import { LocationFixSheet } from '../components/LocationFixSheet';
import { OpeningHoursBadge } from '../components/OpeningHoursBadge';
import { PhotoMemoField } from '../components/PhotoMemoField';
import { SharePlaceSheet } from '../components/SharePlaceSheet';
import { PressableScale } from '../components/PressableScale';
import { StatePill } from '../components/StatePill';
import { StarRating } from '../components/StarRating';
import { hapticLight } from '../services/haptics';
import { categoryIcon } from '../components/PlaceCard';
import { SourcePostCard } from '../components/SourcePostCard';
import { PublicPlaceSource, showOriginalPost } from '../components/PublicPlaceSource';
import { VenuePhoto } from '../components/VenuePhoto';
import { PHOTO_DETAIL_WIDTH, photoUri } from '../utils/photos';
import { PLACE_HERO_HEIGHT, PlaceCover, PlaceHeroOverlay } from '../components/PlaceHero';
import { TagEditor } from '../components/TagEditor';
import { opacity, radius, shadow, spacing, touchSize, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { formatPrice } from '../utils/shareInput';
import { withObjectParticle } from '../utils/userCopy';
import {
  applyPlaceReviewFix,
  clearPlaceReviewNote,
  readPlaceReviewNote,
  type PlaceReviewNote,
} from '../services/placeReviewNotes';
import { venueMenuRows } from '../utils/venueMenu';
import { naverPlaceLink, openRouteLink, routeLinksFor } from '../utils/mapLinks';
import { openWithRouteProvider, rememberRouteProvider, type RouteProvider } from '../services/routePreference';
import { PhotoPickError, loadExpoImagePicker, pickPlacePhoto } from '../services/photoPicker';
import { offerVisitPhoto, uploadVisitPhotoFromLibrary } from '../services/visitPhotoFlow';
import { sharePlaceTogether } from '../services/togetherShare';
import { VISIT_PHOTO_NOTICES, visitPhotoRoomLeft, withVisitPhotos } from '../utils/visitPhotoPrompt';
import { confirmAction } from '../utils/confirmAction';
import { requestInAppChoice, showToast } from '../services/appFeedback';
import { normalizeVisitDate, todayVisitDate, visitDateError, visitDateText } from '../utils/visitRecord';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useConfirmedPlacePhone } from '../hooks/useConfirmedPlacePhone';
import { useVenueMenu } from '../hooks/useVenueMenu';

/**
 * 쏙핀식 하단 액션 바(48px 버튼 + 위아래 여백)가 가리지 않도록 스크롤 끝에 비워 두는 높이.
 * 예전 110px 처럼 손으로 고른 숫자가 아니라, 바 높이에서 계산해 잡는다.
 */
const ACTION_BAR_CLEARANCE = 48 + 28 + 16;

/** 원탭으로 바꿀 수 있는 6종 카테고리(핀맵 보완). */
const CATEGORIES: Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];

const VERDICT_OPTIONS: { value: VisitVerdict; label: string }[] = [
  { value: 'love', label: '또 갈래요' },
  { value: 'ok', label: '괜찮아요' },
  { value: 'skip', label: '글쎄요' },
];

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
  /**
   * 삭제 요청(#10). 주면 이 화면이 서버를 부르지 않고 부모가 5초 되돌리기를 맡는다.
   * 없으면 예전처럼 확인 뒤 바로 `DELETE` 한다(다른 흐름에서 재사용할 때).
   */
  onRequestDelete?: (place: Place) => void;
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
  onRequestDelete,
}: PlaceDetailScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [rating, setRating] = useState(place.rating);
  const wasVisited = place.visited ?? (place.status === 'visited');
  const [visited, setVisited] = useState(wasVisited);
  const [visitVerdict, setVisitVerdict] = useState<VisitVerdict | null>(place.visit_verdict ?? null);
  const [visitNote, setVisitNote] = useState(place.visit_note ?? '');
  const status = visited ? 'visited' : 'before';
  // 함께 담는 폴더에서 다른 사람이 담은 장소는 읽기만 한다.
  const readOnly = place.editable === false;
  const [note, setNote] = useState(place.note ?? '');
  const [saving, setSaving] = useState(false);
  // 도장 칩은 누르는 즉시 서버에 저장한다(기록 저장 버튼을 기다리지 않는다).
  const [stampBusy, setStampBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // 장소 1곳 공유(#20·#21). 링크·카드·스토리 공유를 이 시트에서.
  const [shareOpen, setShareOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 1800);
    return () => clearTimeout(timer);
  }, [saved]);
  const [photos, setPhotos] = useState<PlacePhoto[]>(place.photos ?? []);
  const [photoBusy, setPhotoBusy] = useState(false);
  // 다녀왔어요 기록: 방문 날짜 + 방문 사진(일반 사진과 따로 저장).
  const [visitDate, setVisitDate] = useState(() => visitDateText(place.visited_at));
  const [visitPhotos, setVisitPhotos] = useState<PlacePhoto[]>(place.visit_photos ?? []);
  const [visitPhotoBusy, setVisitPhotoBusy] = useState(false);
  const [visitPhotoMessage, setVisitPhotoMessage] = useState<string | null>(null);
  // 도장을 찍은 직후 사진을 묻는 중인지(연타로 두 번 묻지 않게).
  const visitPhotoPromptRef = useRef(false);
  // '같이 가자': 링크를 받아 공유 창을 여는 동안 버튼을 잠근다.
  const [shareBusy, setShareBusy] = useState(false);
  // 하단 액션 바가 실제로 차지하는 높이(실측). 큰 글씨에서는 바가 커져 고정 여백(92px)을 넘어섰다.
  const [actionBarHeight, setActionBarHeight] = useState(0);
  /**
   * 스크롤 끝에 비워 둘 높이 추가분.
   *
   * 2026-12-18 AI 테스터(소라·큰 글씨): 메모 칸과 `장소 관리` 가 하단 바(길찾기 등)에 가려
   * 끝까지 스크롤해도 읽을 수 없었다. 바 높이를 재서, 고정값(ACTION_BAR_CLEARANCE)보다
   * 바가 크면 그만큼 더 비운다.
   */
  const actionBarExtra = Math.max(
    0,
    Math.round(actionBarHeight) - (insets.bottom + ACTION_BAR_CLEARANCE - spacing.sm),
  );
  const phone = useConfirmedPlacePhone(api, place);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categorySaving, setCategorySaving] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [managementOpen, setManagementOpen] = useState(false);
  /**
   * 5차 C-1: 저장할 때 남긴 "확인 필요" 이유(기기 저장, 서버 스키마 밖).
   * 좌표가 없는 장소는 이 이유를 상세 상단에 보여 주고 바로 `위치 정하기` 로 이어진다.
   */
  const [reviewNote, setReviewNote] = useState<PlaceReviewNote | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (place.has_coords) {
      // 위치를 정했으면 이유는 더 이상 필요 없다.
      setReviewNote(null);
      void clearPlaceReviewNote(AsyncStorage, place.id);
      return undefined;
    }
    void readPlaceReviewNote(AsyncStorage, place.id).then((note) => {
      if (!cancelled) setReviewNote(note);
    });
    return () => {
      cancelled = true;
    };
  }, [place.has_coords, place.id]);
  // 자유 태그(Central Save): 상세에서 바로 추가·삭제하고 그때마다 저장한다.
  const [tags, setTags] = useState<string[]>(place.tags);
  const [tagSaving, setTagSaving] = useState(false);
  const [tagMessage, setTagMessage] = useState<string | null>(null);
  // 태그 연타: 저장 중에 누른 값도 버리지 않고 순서대로 서버에 보낸다.
  const tagBusyRef = useRef(false);
  const pendingTagsRef = useRef<string[] | null>(null);
  const lastSavedTagsRef = useRef<string[]>(place.tags);

  const dirty = status !== place.status || visited !== wasVisited || note.trim() !== (place.note ?? '') ||
    (visited && (rating !== place.rating || visitNote.trim() !== (place.visit_note ?? '') ||
      visitVerdict !== (place.visit_verdict ?? null) || visitDate !== visitDateText(place.visited_at)));
  const venueMenu = useVenueMenu(api, place, undefined, active);
  const food = ['맛집', '카페', '술집'].includes(place.category);
  const menus = venueMenuRows(venueMenu?.menus ?? place.menus);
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
        }, Platform.OS);
        void rememberRouteProvider(provider);
        const event = provider === 'kakao' ? 'kakao_route' : provider === 'tmap' ? 'tmap_route' : 'naver_route';
        void api.trackOutbound(place.id, event).catch(() => undefined);
      } catch {
        showToast('길찾기를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.', { tone: 'error' });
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

  /**
   * '같이 가자' 1탭 공유 — 중간 확인 시트 없이 공유 링크를 받아 공유 창을 바로 연다.
   * 범위 설정(메모·방문 배지)과 링크 폐기는 버튼을 길게 누를 때 여는 기존 시트에 그대로 있다.
   */
  const shareTogether = useCallback(async () => {
    if (shareBusy) return;
    setShareBusy(true);
    setMessage(null);
    try {
      const result = await sharePlaceTogether(api, place);
      if (result.status === 'failed') setMessage(result.message);
    } finally {
      setShareBusy(false);
    }
  }, [api, place, shareBusy]);

  const save = useCallback(async (): Promise<boolean> => {
    if (saving) return false;
    const dateError = visitDateError(visitDate, visited);
    if (dateError) {
      setMessage(dateError);
      return false;
    }
    setSaving(true);
    setSaved(false);
    setMessage(null);
    try {
      const updated = await api.updatePlace(place.id, {
        rating: visited ? rating : wasVisited ? 0 : place.rating, status, note: note.trim() || null, visited,
        visit_verdict: visited ? visitVerdict : null, visit_note: visited ? visitNote.trim() || null : null,
        // 비워 두면 서버가 오늘로 채운다. 직접 넣은 날짜만 그대로 보낸다.
        visited_at: visited ? normalizeVisitDate(visitDate) : null,
      });
      setRating(updated.rating);
      setVisitNote(updated.visit_note ?? '');
      setVisitDate(visitDateText(updated.visited_at));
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
  }, [api, note, onUpdated, place.id, place.rating, rating, saving, status, visitDate, visitNote, visitVerdict, visited, wasVisited]);

  /** 방문 사진 목록을 상세 화면과 부모(지도·목록)에 함께 반영한다. */
  const applyVisitPhotos = useCallback((photos: PlacePhoto[]) => {
    setVisitPhotos(photos);
    onUpdated(withVisitPhotos(place, photos));
  }, [onUpdated, place]);

  /**
   * 다녀왔어요 기록 사진(kind='visit') 한 장을 올린다. 일반 사진(`addPhoto`)과 장수를 따로
   * 세고, 서버 응답의 `visit_photos`를 그대로 반영한다.
   * `ask`가 true면 앨범을 열기 전에 '방문 사진을 남길까요?' 카드로 한 번 묻는다.
   */
  const uploadVisitPhoto = useCallback(async (ask: boolean): Promise<PlacePhoto[] | null> => {
    if (visitPhotoBusy) return null;
    setVisitPhotoBusy(true);
    setVisitPhotoMessage(null);
    try {
      const result = ask
        ? await offerVisitPhoto(api, place.id)
        : await uploadVisitPhotoFromLibrary(api, place.id);
      if (result.status === 'added') {
        applyVisitPhotos(result.photos);
        return result.photos;
      }
      if (result.status === 'failed') setVisitPhotoMessage(result.message);
      return null;
    } finally {
      setVisitPhotoBusy(false);
    }
  }, [api, applyVisitPhotos, place.id, visitPhotoBusy]);

  /** '방문 사진' 칸의 추가 버튼: 이미 마음먹었으니 묻지 않고 앨범을 연다. */
  const addVisitPhoto = useCallback(() => uploadVisitPhoto(false), [uploadVisitPhoto]);

  const deleteVisitPhoto = useCallback(
    async (photo: PlacePhoto) => {
      if (visitPhotoBusy) return;
      setVisitPhotoBusy(true);
      setVisitPhotoMessage(null);
      try {
        const result = await api.deletePlacePhoto(place.id, photo.id);
        applyVisitPhotos(result.visit_photos ?? []);
      } catch (error) {
        setVisitPhotoMessage(toUserMessage(error));
      } finally {
        setVisitPhotoBusy(false);
      }
    },
    [api, applyVisitPhotos, place.id, visitPhotoBusy],
  );

  const removeVisitPhoto = useCallback(
    (photo: PlacePhoto) => {
      if (visitPhotoBusy) return;
      confirmAction({
        title: '이 방문 사진을 지울까요?',
        message: '되돌릴 수 없어요. 다시 보여 주려면 사진을 새로 올려야 해요.',
        confirmLabel: '지우기',
        onConfirm: () => void deleteVisitPhoto(photo),
      });
    },
    [deleteVisitPhoto, visitPhotoBusy],
  );

  /**
   * '다녀왔어요' 칩으로 도장을 **새로 찍은 직후** 방문 사진도 바로 남길지 한 번 묻는다.
   *
   * 카드는 앱 공용 확인 카드(`requestInAppConfirm`)라 이 화면 위에서 그대로 뜨고(모달 위 확인
   * 카드 문제는 `2bd11dc`의 오버레이 호스트가 맡는다), '사진 추가'를 고르면 앨범이 바로 열린다.
   */
  const offerVisitPhotoAfterStamp = useCallback(async () => {
    if (readOnly || visitPhotoPromptRef.current) return;
    if (!visitPhotoRoomLeft(visitPhotos.length)) {
      setVisitPhotoMessage(VISIT_PHOTO_NOTICES.full);
      return;
    }
    visitPhotoPromptRef.current = true;
    try {
      const photos = await uploadVisitPhoto(true);
      if (photos) {
        hapticLight('success');
        setMessage(VISIT_PHOTO_NOTICES.added);
      }
    } finally {
      visitPhotoPromptRef.current = false;
    }
  }, [readOnly, uploadVisitPhoto, visitPhotos.length]);

  /**
   * '다녀왔어요' 칩 원탭: 방문 상태만 바로 저장한다(적던 메모·별점은 건드리지 않는다).
   * 성공하면 부모에 알려 지도 핀·목록도 같이 바뀌고, 실패하면 원래 상태로 되돌린다.
   * 도장을 새로 찍었을 때만 방문 사진을 권한다.
   */
  const toggleVisitedNow = useCallback(async () => {
    if (readOnly || stampBusy || saving) return;
    const next = !visited;
    setVisited(next);
    const nextDate = next ? visitDate || todayVisitDate() : '';
    if (next && !visitDate) setVisitDate(nextDate);
    setStampBusy(true);
    setMessage(null);
    let stamped = false;
    try {
      const updated = await api.updatePlace(place.id, {
        visited: next,
        visited_at: next ? normalizeVisitDate(nextDate) : null,
      });
      setVisitDate(visitDateText(updated.visited_at));
      onUpdated(updated);
      hapticLight(next ? 'success' : 'select');
      setMessage(next ? '다녀왔어요 도장을 찍었어요' : '도장을 지웠어요');
      stamped = next;
    } catch (error) {
      setVisited(!next);
      if (!next) setVisitDate(todayVisitDate());
      setMessage(toUserMessage(error));
    } finally {
      setStampBusy(false);
    }
    // 도장을 지울 때(next === false)는 묻지 않는다.
    if (stamped) void offerVisitPhotoAfterStamp();
  }, [api, offerVisitPhotoAfterStamp, onUpdated, place.id, saving, stampBusy, visitDate, visited, readOnly]);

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
    confirmAction({
      title: '장소를 지울까요?',
      message: `${withObjectParticle(place.name)} 내 지도에서 지웁니다. 이 장소로 만든 공유 링크도 함께 폐기돼요. 5초 안에 되돌릴 수 있어요.`,
      confirmLabel: '지우기',
      onConfirm: () => {
        if (onRequestDelete) {
          // 부모(App)가 화면에서 바로 숨기고 5초 스낵바로 되돌리기를 받는다.
          onRequestDelete(place);
          return;
        }
        setDeleting(true);
        api
          .deletePlace(place.id)
          .then(() => onDeleted(place.id))
          .catch((error: unknown) => setMessage(toUserMessage(error)))
          .finally(() => setDeleting(false));
      },
    });
  }, [api, onDeleted, onRequestDelete, place]);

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
      // 웹 미리보기에는 3버튼 카드가 없어 확인창으로 같은 뜻을 전한다.
      confirmAction({
        title: '저장하지 않고 나갈까요?',
        message: '저장하지 않은 기록이 사라져요.',
        confirmLabel: '나가기',
        onConfirm: onBack,
      });
      return;
    }
    const inApp = requestInAppChoice({
      title: '저장하지 않고 나갈까요?',
      message: '저장하지 않은 기록이 사라져요.',
      options: [{ label: '저장하고 나가기' }, { label: '그냥 나가기', destructive: true }],
    });
    if (inApp) {
      void inApp.then((index) => {
        if (index === 0) void saveAndLeave();
        else if (index === 1) onBack();
      });
      return;
    }
    // 앱 안 선택 카드 호스트가 없을 때(테스트·웹 미리보기)는 시스템 알림창 대신
    // 저장 쪽 한 갈래만 확인한다 — 기록을 말없이 버리지 않는 것이 목적이다(A-3).
    confirmAction({
      title: '저장하지 않고 나갈까요?',
      message: '저장하지 않은 기록이 사라져요.',
      confirmLabel: '저장하고 나가기',
      destructive: false,
      onConfirm: () => void saveAndLeave(),
    });
  }, [dirty, onBack, saveAndLeave]);

  useAndroidBack(requestBack, active);

  // 사진 카드가 이름을 보여 주므로, 헤더 제목은 사진을 지나 스크롤했을 때 살짝 나타난다
  // (같은 이름이 위아래로 두 번 보이지 않게).
  const scrollY = useRef(new Animated.Value(0)).current;
  const titleOpacity = scrollY.interpolate({
    inputRange: [PLACE_HERO_HEIGHT - 70, PLACE_HERO_HEIGHT - 10],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const heroAddress = place.address || [place.region, place.station].filter(Boolean).join(' · ') || null;
  // 내가 올린 사진도 큰 사진 갤러리 앞에 세운다(2026-12-13 "사진 5장"). 매장 사진과 이어 최대 6장.
  const heroExtraUris = useMemo(
    () => photos.map((photo) => photoUri(api.baseUrl, photo, { width: PHOTO_DETAIL_WIDTH })),
    [api.baseUrl, photos],
  );
  const heroOverlay = (
    <PlaceHeroOverlay
      name={place.name}
      category={place.category}
      address={heroAddress}
      saved={!place.is_sample}
      onPressCategory={readOnly ? undefined : () => setCategoryOpen((open) => !open)}
      categoryExpanded={categoryOpen}
      categoryBusy={categorySaving}
    />
  );

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        {/* 좌우 폭을 같게 잡아 제목이 오른쪽으로 밀리지 않게 한다(5차 점검). */}
        <View style={styles.headerSide}>
          <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="뒤로" onPress={requestBack} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={colors.ink} />
          </PressableScale>
        </View>
        <Animated.View style={[styles.headerTitleWrap, { opacity: titleOpacity }]}>
          <Text style={styles.headerTitle} kind="display" numberOfLines={1}>
            {place.name}
          </Text>
        </Animated.View>
        <View style={[styles.headerSide, styles.headerActions]}>
          {/* 공유는 하단 액션 바로 옮겼다(헤더에 같은 버튼을 두 번 두지 않는다). */}
          {readOnly ? <View style={styles.headerSpacer} /> : (
            <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="삭제" hapticKind="warning" onPress={confirmDelete} style={styles.back}>
              {deleting ? <ActivityIndicator size="small" color={colors.danger} /> : <Ionicons name="trash-outline" size={20} color={colors.danger} />}
            </PressableScale>
          )}
        </View>
      </View>

      <Animated.ScrollView keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + ACTION_BAR_CLEARANCE + actionBarExtra }]}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}>
        {/* 쏙핀식 사진 카드: 큰 사진 위에 이름·카테고리 칩·주소를 얹는다. 사진이 없으면 아이콘 카드.
            사진 프레임(VenuePhoto·PlaceCover)이 스스로 둥글게 자르므로, 카드가 사진 출처 줄까지
            잘라 내지 않도록 여기서는 모서리를 깎지 않는다(2026-12-09 C-1). */}
        <View>
          {/* 주소가 없어도 저장된 장소면 서버가 좌표로 사진을 찾아본다(링크로 담은 장소). */}
          {!place.is_sample ? (
            <VenuePhoto key={JSON.stringify([place.name, place.address])} api={api} placeId={place.id} gallery
              extraUris={heroExtraUris}
              height={PLACE_HERO_HEIGHT} overlay={heroOverlay}
              fallback={<PlaceCover place={place} height={PLACE_HERO_HEIGHT} overlay={heroOverlay} />} />
          ) : (
            <PlaceCover place={place} height={PLACE_HERO_HEIGHT} overlay={heroOverlay} />
          )}
          {place.is_sample ? <Text style={styles.sampleFloating}>샘플</Text> : null}
        </View>
        {!place.is_sample ? <OpeningHoursBadge api={api} placeId={place.id} detailed style={styles.hoursBadge} /> : null}

        {/* 5차 C(2): 핀이 없는 장소는 이유도 없이 사라진 것처럼 보였다. 상세 상단에서
            "지도에 핀이 없어요" 한 줄과, 저장할 때 남긴 이유(있으면) + 바로 `위치 정하기` 를 둔다. */}
        {place.has_coords ? null : (
          <View style={styles.coordBanner}>
            <View style={styles.coordBannerHead}>
              <Ionicons name="location-outline" size={16} color={colors.accent} />
              <Text style={styles.coordBannerTitle}>지도에 핀이 없어요</Text>
            </View>
            <Text style={styles.coordBannerBody}>
              {reviewNote?.message ?? '위치를 정해 주세요'}
            </Text>
            {readOnly ? null : (
              <Button label="위치 정하기" icon="map-outline" size="sm" onPress={() => setLocationOpen(true)} />
            )}
          </View>
        )}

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
                  <Ionicons name={categoryIcon(item)} size={16} color={on ? colors.onPrimary : colors.inkSoft} />
                  <Text style={[styles.categoryOptionText, on ? styles.categoryOptionTextOn : null]}>{item}</Text>
                </PressableScale>
              );
            })}
          </View>
        ) : null}

        {/* 2026-12-17: 지도 앱 세 버튼은 하단 고정 바의 `길찾기`(같은 앱 고르기)와 같은 일을 했다.
            한 화면에 같은 기능을 두 번 두지 않는다 — 고르는 창은 하단 `길찾기` 하나만 연다. */}

        <View style={styles.routeRow}>
          {phone ? (
            <PressableScale accessibilityRole="link" accessibilityLabel={`${phone} 전화 걸기`}
              onPress={() => void Linking.openURL(`tel:${phone.replace(/[^+0-9]/g, '')}`).catch(() => {
                showToast('전화 앱을 열지 못했어요.', { tone: 'error' });
              })}
              containerStyle={styles.routeSlot} style={styles.routeButton}
            >
              <Ionicons name="call-outline" size={16} color={colors.ink} />
              <Text style={styles.routeText}>전화</Text>
            </PressableScale>
          ) : null}
          <PressableScale accessibilityRole="link" accessibilityLabel={food ? '네이버에서 사진·메뉴 보기' : '네이버지도에서 매장 정보 보기'}
            onPress={() => void openRouteLink(naverPlaceLink(place, food ? 'menu' : 'home'), Linking).catch(() => {
              showToast('네이버 지도를 열지 못했어요.', { tone: 'error' });
            })}
            containerStyle={styles.routeSlot} style={styles.routeButton}>
            <Ionicons name="storefront-outline" size={16} color={colors.ink} />
            <Text style={styles.routeText}>{food ? '사진·메뉴' : '매장 정보'}</Text>
          </PressableScale>
        </View>

        {/* 원본 게시물은 상세 위쪽에 두어 한눈에 다시 열 수 있게 한다. */}
        <PublicPlaceSource url={place.source_url} />
        {place.source_url && showOriginalPost(place.source_url, place.source_platform) ? (
          <View style={styles.sourceSection}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>원본 게시물</Text>
            <SourcePostCard url={place.source_url} platform={place.source_platform} />
          </View>
        ) : null}

        {/* 폴더에 담기는 하단 고정 바의 폴더 버튼 하나뿐이다(2026-12-17 중복 제거). */}

        <View style={styles.card}>
          <PhotoMemoField
            photos={photos}
            baseUrl={api.baseUrl}
            note={note}
            onChangeNote={setNote}
            showNote={false}
            largePhotos
            onAdd={() => void addPhoto()}
            onRemoveSaved={readOnly ? undefined : removePhoto}
            picking={photoBusy}
            addDisabled={readOnly}
            hint={photoMessage}
          />
        </View>

        {menus.length > 0 ? (
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{venueMenu || place.menu_source ? '메뉴' : '저장된 메뉴'}</Text>
            {menus.map((menu, index) => (
              <View key={`${menu.name}-${index}`} style={styles.menuRow}>
                {menu.image ? (
                  <Image source={{ uri: menu.image }} style={styles.menuThumb} contentFit="cover"
                    cachePolicy="memory-disk" accessibilityIgnoresInvertColors />
                ) : null}
                <View style={styles.menuText}>
                  <View style={styles.menuLine}>
                    <Text style={styles.menuName}>{menu.name}</Text>
                    <Text style={styles.menuPrice}>{formatPrice(menu.price)}</Text>
                  </View>
                  {menu.description ? (
                    <Text style={styles.menuDescription} numberOfLines={2}>{menu.description}</Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {place.has_coords && place.coord_accuracy === 'approx' ? (
          <Text style={styles.coord}>대략적인 위치예요</Text>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>내 기록</Text>
          <StatePill
            label={visited ? '다녀옴' : '다녀왔어요'}
            on={visited}
            tone="mint"
            busy={stampBusy}
            disabled={saving || readOnly || stampBusy}
            accessibilityLabel={visited ? '다녀왔어요 도장 해제' : '다녀왔어요 도장 찍기'}
            onPress={() => void toggleVisitedNow()}
            style={styles.statusChip}
            faceStyle={styles.statusPillFace}
            textStyle={styles.statusText}
          />
          {visited ? (
            <FadeView rise={3}>
              <View style={styles.verdictRow} accessibilityLabel="다녀온 느낌 고르기">
                {VERDICT_OPTIONS.map((option) => {
                  const on = visitVerdict === option.value;
                  return (
                    <StatePill key={option.value}
                      label={option.label}
                      on={on}
                      tone="honey"
                      disabled={saving || readOnly}
                      onPress={() => setVisitVerdict(on ? null : option.value)}
                      style={styles.verdictChip}
                      faceStyle={styles.verdictPillFace}
                      textStyle={styles.verdictText}
                    />
                  );
                })}
              </View>
              <StarRating
                value={rating}
                onChange={setRating}
                disabled={saving || readOnly}
              />

              {/* 입력칸과 `오늘` 버튼의 **아랫선을 맞춘다**(2026-12-17 IMG_9842: 버튼이 힌트 줄
                  아래로 붕 떠 있었다). 힌트는 줄 밖으로 빼 같은 줄 높이에 영향을 주지 않게 한다. */}
              <View style={styles.visitDateRow}>
                <View style={styles.visitDateField}>
                  <Field label="방문 날짜" value={visitDate} onChangeText={setVisitDate}
                    placeholder="2026-12-05" maxLength={10} editable={!saving && !readOnly} />
                </View>
                <Button label="오늘" size="sm" variant="secondary" disabled={saving || readOnly}
                  onPress={() => setVisitDate(todayVisitDate())} />
              </View>
              <PhotoMemoField
                photos={visitPhotos}
                baseUrl={api.baseUrl}
                note=""
                onChangeNote={() => undefined}
                showNote={false}
                label="방문 사진"
                onAdd={() => void addVisitPhoto()}
                onRemoveSaved={readOnly ? undefined : removeVisitPhoto}
                picking={visitPhotoBusy}
                addDisabled={readOnly}
                hint={visitPhotoMessage}
              />

              <Field label="한줄평" value={visitNote} onChangeText={setVisitNote}
                placeholder="방문한 느낌을 남겨보세요" maxLength={120} editable={!saving && !readOnly} />
            </FadeView>
          ) : null}
          <Field
            label="한줄 메모"
            value={note}
            onChangeText={setNote}
            placeholder="기억할 내용을 적어보세요"
            multiline
            maxLength={200}
            editable={!readOnly}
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
          {!readOnly && (dirty || saving) ? <Button label="기록 저장" onPress={() => void save()}
            loading={saving} disabled={saving} size="sm" /> : null}
        </View>

        <View style={styles.card}>
          <PressableScale accessibilityRole="button" accessibilityState={{ expanded: managementOpen }}
            style={styles.locationHead} onPress={() => setManagementOpen((open) => !open)}>
            <Text style={styles.sectionTitle}>장소 관리</Text>
            <Ionicons name={managementOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.inkSoft} />
          </PressableScale>
          {managementOpen ? <>
            {readOnly ? null : (
              <Button label="위치 수정" icon="create-outline" variant="ghost" onPress={() => setLocationOpen(true)} />
            )}
            {/* 하단 '길찾기'와 다른 일이다 — 다음부터 열 기본 지도 앱을 고른다(2026-12-17 이름을 분명히). */}
            {routeLinks ? <Button label="기본 지도 앱 바꾸기" variant="ghost" onPress={() => void openWithRouteProvider(openRoute, true)} /> : null}
            {readOnly ? null : (
              <>
                <View style={styles.locationHead}>
                  <Text style={styles.sectionTitle}>태그</Text>
                  {tagSaving ? <ActivityIndicator size="small" color={colors.inkFaint} /> : null}
                </View>
                <TagEditor vocabulary={tagVocabulary} selected={tags}
                  onChange={(next) => void saveTags(next)} hint={tagMessage ?? undefined} />
              </>
            )}
          </> : null}
        </View>

        {place.affiliate ? (
          <PressableScale
            accessibilityRole="link"
            accessibilityLabel={`${place.affiliate.provider_label} 제휴 링크 열기`}
            onPress={openAffiliate}
            intensity="card"
            style={styles.affiliateRow}
          >
            <Text style={styles.affiliateText}>{place.affiliate.label}</Text>
            <Text style={styles.affiliateBadge}>{place.affiliate.disclosure}</Text>
            <Ionicons name="open-outline" size={16} color={colors.inkFaint} />
          </PressableScale>
        ) : null}

      </Animated.ScrollView>

      <LocationFixSheet
        visible={locationOpen}
        covered={!active}
        api={api}
        place={place}
        onClose={() => setLocationOpen(false)}
        onSaved={(updated) => {
          setLocationOpen(false);
          // 6차 B: 위치를 정했으면 "지도에 핀이 없어요" 이유를 그 자리에서 지운다.
          // 이름을 고쳤으면 "이름 확인" 이유도 함께 풀린다(상세의 위치 수정 시트가 이름도 받는다).
          void applyPlaceReviewFix(AsyncStorage, updated.id, {
            hasCoords: updated.has_coords,
            nameConfirmed: updated.name.trim() !== place.name.trim(),
          }).then((next) => setReviewNote(next));
          onUpdated(updated);
        }}
      />

      <SharePlaceSheet
        api={api}
        place={place}
        visible={shareOpen && active}
        onClose={() => setShareOpen(false)}
        onToast={(message, tone) => showToast(message, { tone })}
      />

      {/* 쏙핀식 하단 액션 바: 담기 · 길찾기 · 공유를 스크롤과 상관없이 손 닿는 곳에 둔다. */}
      {!place.is_sample ? (
        <View style={[styles.actionBar, { paddingBottom: insets.bottom + spacing.sm }]}
          onLayout={(event) => {
            const height = Math.round(event.nativeEvent.layout.height);
            setActionBarHeight((current) => (current === height ? current : height));
          }}>
          {readOnly ? null : (
            <PressableScale accessibilityRole="button" accessibilityLabel="폴더에 담기"
              onPress={onOpenPlaceFolders} style={styles.actionIcon}>
              <Ionicons name="folder-outline" size={20} color={colors.ink} />
            </PressableScale>
          )}
          <PressableScale accessibilityRole="button" accessibilityLabel="길찾기"
            accessibilityState={{ disabled: !routeLinks }}
            disabled={!routeLinks}
            onPress={() => { if (routeLinks) void openWithRouteProvider(openRoute); }}
            containerStyle={styles.actionPrimarySlot}
            style={[styles.actionPrimary, !routeLinks ? styles.actionPrimaryOff : null]}>
            <Ionicons name="navigate" size={16} color={colors.onPrimary} />
            <Text kind="tight" style={styles.actionPrimaryText}>길찾기</Text>
          </PressableScale>
          {/* 2026-12-18 AI 테스터(소라): 종이비행기 아이콘만 있어서 '같이 가자'를 못 찾았다.
              아이콘 옆에 이름을 붙여, 처음 보는 사람도 누르기 전에 무엇인지 알게 한다. */}
          <PressableScale accessibilityRole="button" accessibilityLabel="같이 가자 — 이곳 공유하기"
            accessibilityHint="누르면 같이 가자 공유 창이 바로 열려요. 길게 누르면 공유 설정이 열려요."
            accessibilityState={{ busy: shareBusy }}
            disabled={shareBusy}
            onPress={() => void shareTogether()} onLongPress={() => setShareOpen(true)}
            style={styles.actionShare}>
            {shareBusy ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <>
                <Ionicons name="paper-plane-outline" size={20} color={colors.ink} />
                <Text kind="tight" style={styles.actionShareText}>같이 가자</Text>
              </>
            )}
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  back: { width: 40, height: 40, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  // 좌우에 같은 폭(40 + 40 + 8)을 두어 가운데 제목이 정확히 중앙에 온다.
  headerSide: { width: 88, height: 40, flexDirection: 'row', alignItems: 'center' },
  headerActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  // 읽기 전용에서 삭제 버튼 자리를 채우는 빈 자리(배경·테두리 없음).
  headerSpacer: { width: 40, height: 40 },
  shareButton: { width: 40, height: 40, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  headerTitle: { ...typography.title, color: colors.ink, flex: 1, textAlign: 'center' },
  body: { padding: spacing.lg, gap: spacing.md },
  // 하단 액션 바(쏙핀): 화면 끝에 붙고 위쪽만 헤어라인으로 나뉜다.
  actionBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    ...shadow.md,
  },
  actionIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  /** 남는 폭은 바깥 Pressable 이 차지한다(style 은 안쪽 View 로 간다). */
  actionPrimarySlot: { flex: 1, minWidth: 0 },
  // '같이 가자'는 아이콘 옆에 이름을 붙인 알약 — 공유가 숨어 있던 문제(2026-12-18).
  actionShare: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  actionShareText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  actionPrimary: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.primary,
  },
  actionPrimaryOff: { opacity: opacity.disabled },
  actionPrimaryText: { ...typography.heading, color: colors.onPrimary, fontFamily: fontFamily.bold },
  // 사진 위 오버레이가 이름을 보여 주므로 헤더 제목은 스크롤하면 생긴다.
  headerTitleWrap: { flex: 1, justifyContent: 'center' },
  sampleFloating: {
    ...typography.caption,
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    color: colors.white,
    backgroundColor: 'rgba(10,14,20,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  hoursBadge: { marginTop: -spacing.xs },
  categoryPicker: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: colors.card,
    borderRadius: radius.card, borderCurve: 'continuous',
    padding: spacing.md,
  },
  categoryOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    minHeight: 36,
  },
  categoryOptionOn: { backgroundColor: colors.primary },
  categoryOptionText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
  categoryOptionTextOn: { color: colors.onPrimary, fontFamily: fontFamily.bold },
  // 9차 B: 제목+화살표만 있어 누를 수 있는 줄이 22px 였다 — 터치 영역을 44pt 로 올린다(보이는 모양 그대로).
  locationHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: touchSize },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tag: {
    ...typography.caption,
    color: colors.accentDark,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
    fontFamily: fontFamily.medium,
  },
  // 쏙핀식 카드: 회색 면 대신 흰 면 + 헤어라인 테두리(사진·메뉴·기록이 같은 결로 놓인다).
  card: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    borderRadius: radius.card, borderCurve: 'continuous',
    padding: spacing.screen,
    gap: spacing.md,
  },
  sectionTitle: { ...typography.heading, color: colors.ink },
  // 5차 C: 핀이 없는 장소의 이유 배너(상세 상단). 경고색은 글자·아이콘에만 쓴다.
  coordBanner: {
    marginTop: spacing.sm,
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    borderRadius: radius.card, borderCurve: 'continuous',
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.md,
  },
  coordBannerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  coordBannerTitle: { ...typography.heading, color: colors.ink, flex: 1 },
  coordBannerBody: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.regular, lineHeight: 19 },
  verdictRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  verdictChip: { minHeight: 40, justifyContent: 'center' },
  verdictPillFace: { minHeight: 32, paddingHorizontal: 16, paddingVertical: 8 },
  verdictText: { ...typography.small, fontFamily: fontFamily.medium },
  visitDateRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  visitDateField: { flex: 1 },
  visitDateHint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, marginTop: -spacing.xs },
  sourceSection: { gap: spacing.xs },
  // 2026-12-17 IMG_9842: 밤 배경에서 거의 안 보이던 안내 줄. 잉크에 한 단계 가까운 색으로 올린다.
  routeHint: { ...typography.small, fontSize: 12, lineHeight: 17, color: colors.inkSoft, fontFamily: fontFamily.regular },
  // 다녀옴 칩: 터치 영역만 잡고 면은 StatePill 이 켜짐/꺼짐 색을 이어 그린다(2026-12-17).
  statusChip: { minHeight: 44, justifyContent: 'center' },
  statusPillFace: { minHeight: 36, paddingHorizontal: 16, paddingVertical: 8 },
  statusText: { ...typography.small, fontFamily: fontFamily.medium },
  statusTextOn: { color: colors.mint },
  error: { ...typography.caption, color: colors.danger },
  savedFeedback: { ...typography.small, color: colors.mintDeep },
  menuRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  menuLine: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  menuText: { flex: 1, gap: 2 },
  menuThumb: { width: 44, height: 44, borderRadius: radius.chip, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  menuName: { ...typography.body, color: colors.ink, flex: 1 },
  menuPrice: { ...typography.small, color: colors.inkSoft },
  menuDescription: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  coord: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  routeRow: { flexDirection: 'row', gap: spacing.sm },
  routeSlot: { flex: 1 },
  routeButton: {
    minHeight: 48,
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  routeText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.medium },
  routePrimary: { backgroundColor: colors.primary },
  routeSecondary: { backgroundColor: colors.surface },
  routePrimaryText: { color: colors.onPrimary },
  affiliateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  affiliateText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.medium, flex: 1 },
  affiliateBadge: {
    ...typography.caption,
    color: colors.accent,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
  },
});
