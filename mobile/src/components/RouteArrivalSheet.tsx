import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Place, PlacePhoto } from '../api/types';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import { uploadVisitPhotoFromLibrary } from '../services/visitPhotoFlow';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { arrivalVisitPatch, routePlaceFromSaved, routeStopSavePayload } from '../utils/routeArrival';
import type { RoutePlace } from '../utils/routePlanner';
import { isTemporaryRouteStop } from '../utils/routeStops';
import { VISIT_PHOTO_NOTICES, visitPhotoRoomLeft, withVisitPhotos } from '../utils/visitPhotoPrompt';
import { todayVisitDate } from '../utils/visitRecord';
import { AppText as Text } from './AppText';
import { PhotoMemoField } from './PhotoMemoField';
import { PressableScale } from './PressableScale';
import { StarRating } from './StarRating';

export interface RouteArrivalSheetProps {
  api: ApiClient;
  /** 도착한 곳 — 지금 구간의 목적지. */
  stop: RoutePlace;
  /** 동선에서의 번호(1부터). */
  stopNumber: number;
  onClose: () => void;
  /** 임시 경유지가 저장되거나 방문 기록이 갱신되면 부모 동선의 같은 자리를 바꾼다. */
  onStopUpdated: (previousId: string, updated: RoutePlace) => void;
}

/**
 * 도착 기록 시트(2026-12-21).
 *
 * 이동 콘솔의 `도착` 버튼을 누르면 바로 열린다. 앱의 기존 방문 기록과 같은 저장을 쓴다.
 * - 별점(1~5)과 방문 사진(`kind='visit'`, 최대 5장)을 남긴다.
 * - 저장된 장소는 `PATCH /api/places/{id}` 로 `visited`·`rating`·`visited_at` 을 남기고,
 *   사진은 `POST /api/places/{id}/photos` 로 바로 올라가 상세·목록의 '방문 사진'에 그대로 보인다.
 * - 검색·지도 탭으로 만든 임시 경유지는 처음 저장할 때 `POST /api/places`(`reuse_existing`)로
 *   내 장소에 저장하고, 동선의 같은 자리를 진짜 장소 id로 바꾼 뒤 같은 기록을 남긴다.
 */
export function RouteArrivalSheet({
  api,
  stop,
  stopNumber,
  onClose,
  onStopUpdated,
}: RouteArrivalSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();

  // 이 시트가 열렸던 첫 경유지 id. 임시 경유지인지 판단할 때만 쓴다.
  const initialIdRef = useRef(stop.id);
  // 저장이 진행되며 바뀌는 현재 장소 id. 부모 동선의 stop id 도 이 값으로 바뀐다.
  const stopIdRef = useRef(stop.id);
  const savedPlaceRef = useRef<Place | null>(isTemporaryRouteStop(stop.id) ? null : (stop as Place));
  const creatingRef = useRef<Promise<Place> | null>(null);
  const mountedRef = useRef(true);
  /** 사용자가 별점·사진을 만진 뒤 늦게 도착한 상세 조회가 그 값을 덮지 않게 한다. */
  const userTouchedRef = useRef(false);

  const [rating, setRating] = useState(stop.rating ?? 0);
  const [photos, setPhotos] = useState<PlacePhoto[]>(stop.visit_photos ?? []);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 저장된 장소는 상세 응답의 방문 사진이 목록 응답(빈 배열)보다 정확하다 — 열 때 한 번 채운다.
  useEffect(() => {
    if (isTemporaryRouteStop(initialIdRef.current)) return undefined;
    let active = true;
    void api
      .getPlace(initialIdRef.current)
      .then((full) => {
        if (!active || userTouchedRef.current) return;
        savedPlaceRef.current = full;
        setRating(full.rating ?? 0);
        setPhotos(full.visit_photos ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  /**
   * 기록을 남길 수 있는 저장 장소를 보장한다. 임시 경유지면 한 번만 저장하고, 성공하면
   * 부모 동선의 같은 자리를 저장된 장소로 바꿔 이어서 같은 id를 쓴다.
   */
  const ensureSavedPlace = useCallback(async (): Promise<Place> => {
    if (!isTemporaryRouteStop(stopIdRef.current)) {
      return savedPlaceRef.current ?? (stop as Place);
    }
    if (creatingRef.current) return creatingRef.current;

    const task = api
      .createPlace(routeStopSavePayload(stop), { reuseExisting: true })
      .then((saved) => {
        const previousId = stopIdRef.current;
        stopIdRef.current = saved.id;
        savedPlaceRef.current = saved;
        if (mountedRef.current) {
          setRating(saved.rating ?? 0);
          setPhotos((current) => (current.length ? current : (saved.visit_photos ?? [])));
        }
        onStopUpdated(previousId, routePlaceFromSaved(stop, saved));
        return saved;
      })
      .finally(() => {
        creatingRef.current = null;
      });
    creatingRef.current = task;
    return task;
  }, [api, onStopUpdated, stop]);

  const refreshPlace = useCallback(
    (place: Place, nextPhotos?: PlacePhoto[]) => {
      savedPlaceRef.current = place;
      const merged = nextPhotos ? withVisitPhotos(place, nextPhotos) : place;
      onStopUpdated(stopIdRef.current, routePlaceFromSaved(stop, merged));
    },
    [onStopUpdated, stop],
  );

  const addPhoto = useCallback(async () => {
    if (photoBusy || saving) return;
    userTouchedRef.current = true;
    if (!visitPhotoRoomLeft(photos.length)) {
      setNotice(VISIT_PHOTO_NOTICES.full);
      return;
    }
    setPhotoBusy(true);
    setMessage(null);
    setNotice(null);
    try {
      const saved = await ensureSavedPlace();
      const result = await uploadVisitPhotoFromLibrary(api, saved.id);
      if (!mountedRef.current) return;
      if (result.status === 'added') {
        setPhotos(result.photos);
        refreshPlace(savedPlaceRef.current ?? saved, result.photos);
        hapticLight('success');
        setNotice(VISIT_PHOTO_NOTICES.added);
      } else if (result.status === 'failed') {
        setMessage(result.message);
      }
    } catch (error) {
      if (mountedRef.current) setMessage(toUserMessage(error));
    } finally {
      if (mountedRef.current) setPhotoBusy(false);
    }
  }, [api, ensureSavedPlace, photoBusy, photos.length, refreshPlace, saving]);

  const saveVisit = useCallback(async () => {
    if (saving || photoBusy) return;
    userTouchedRef.current = true;
    setSaving(true);
    setMessage(null);
    setNotice(null);
    try {
      const saved = await ensureSavedPlace();
      const patch = arrivalVisitPatch({
        rating,
        visitedAt: saved.visited_at ?? stop.visited_at,
        today: todayVisitDate(),
      });
      const updated = await api.updatePlace(saved.id, patch);
      if (!mountedRef.current) return;
      savedPlaceRef.current = updated;
      setRating(updated.rating ?? rating);
      setPhotos(updated.visit_photos ?? photos);
      refreshPlace(updated, updated.visit_photos ?? photos);
      hapticLight('success');
      setNotice('도착 기록을 남겼어요');
    } catch (error) {
      if (mountedRef.current) setMessage(toUserMessage(error));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, [ensureSavedPlace, photoBusy, photos, rating, refreshPlace, saving, stop.visited_at]);

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <View style={styles.scrim} />
      <View
        accessibilityViewIsModal
        style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}
      >
        <View style={styles.head}>
          <View style={styles.headText}>
            <Text style={styles.eyebrow}>도착 기록 · {stopNumber}번</Text>
            <Text accessibilityRole="header" style={styles.title} numberOfLines={1}>{stop.name}</Text>
          </View>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="도착 기록 닫기"
            onPress={onClose}
            disabled={saving || photoBusy}
            hitSlop={6}
            style={styles.close}
          >
            <Ionicons name="close" size={20} color={colors.inkSoft} />
          </PressableScale>
        </View>

        <View style={styles.ratingBlock}>
          <Text style={styles.label}>별점</Text>
          <StarRating
            value={rating}
            onChange={(next) => {
              userTouchedRef.current = true;
              setRating(next);
              setNotice(null);
            }}
            disabled={saving || photoBusy}
            size={30}
          />
        </View>

        <PhotoMemoField
          photos={photos}
          baseUrl={api.baseUrl}
          note=""
          onChangeNote={() => undefined}
          showNote={false}
          label="방문 사진"
          onAdd={() => void addPhoto()}
          picking={photoBusy}
          addDisabled={saving}
        />
        <Text style={styles.photoHint}>최대 5장</Text>

        {message ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>
        ) : null}
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>
        ) : null}

        <View style={styles.footer}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="도착 기록 닫기"
            onPress={onClose}
            disabled={saving || photoBusy}
            containerStyle={styles.slot}
            style={[styles.actionButton, styles.secondaryButton, saving || photoBusy ? styles.off : null]}
          >
            <Text style={styles.secondaryText}>닫기</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={saving ? '도착 기록 저장 중' : '도착 기록 저장'}
            accessibilityState={{ busy: saving, disabled: saving || photoBusy }}
            onPress={() => void saveVisit()}
            disabled={saving || photoBusy}
            containerStyle={styles.slot}
            style={[styles.actionButton, styles.primaryButton, photoBusy ? styles.off : null]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <Ionicons name="checkmark-circle-outline" size={20} color={colors.onPrimary} />
            )}
            <Text style={styles.primaryText}>{saving ? '저장 중' : '기록 저장'}</Text>
          </PressableScale>
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 40, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
    ...shadow.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  eyebrow: { ...typography.caption, fontSize: 12, fontFamily: fontFamily.bold, color: colors.accentDark, lineHeight: 18 },
  title: { ...typography.title, fontSize: 21, fontFamily: fontFamily.bold, color: colors.ink, lineHeight: 28 },
  close: {
    width: 32,
    height: 32,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  ratingBlock: { gap: spacing.xs },
  label: { ...typography.small, fontSize: 13, fontFamily: fontFamily.bold, color: colors.inkSoft, lineHeight: 18 },
  photoHint: { ...typography.caption, fontSize: 12, fontFamily: fontFamily.regular, color: colors.inkFaint, lineHeight: 18 },
  notice: { ...typography.small, fontSize: 13, fontFamily: fontFamily.medium, color: colors.accentDark, lineHeight: 18 },
  error: { ...typography.small, fontSize: 13, fontFamily: fontFamily.medium, color: colors.danger, lineHeight: 18 },
  footer: { flexDirection: 'row', gap: spacing.sm },
  slot: { flex: 1 },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    borderRadius: radius.control, borderCurve: 'continuous',
    paddingHorizontal: spacing.sm,
  },
  secondaryButton: { backgroundColor: colors.surfaceWarm },
  secondaryText: { ...typography.body, fontSize: 15, fontFamily: fontFamily.bold, letterSpacing: 0, color: colors.ink },
  primaryButton: { backgroundColor: colors.primary },
  primaryText: { ...typography.body, fontSize: 15, fontFamily: fontFamily.bold, letterSpacing: 0, color: colors.onPrimary },
  off: { opacity: 0.42 },
});
