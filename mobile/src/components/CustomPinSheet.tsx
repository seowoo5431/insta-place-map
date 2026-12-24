import {  useEffect, useRef, useState, type ComponentRef, useMemo } from 'react';
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { hapticLight } from '../services/haptics';
import { PhotoPickError, loadExpoImagePicker, pickPlacePhoto, type PickedPhoto } from '../services/photoPicker';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { canAddPhoto, pendingPhotoUri } from '../utils/photos';
import { pinInitialName, pinPhotoNotice, uploadPickedPhotos } from '../utils/pinPick';
import { AppImage } from './AppImage';
import { Button } from './Button';
import { PressableScale } from './PressableScale';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface CustomPinPoint {
  latitude: number;
  longitude: number;
}

export interface CustomPinSheetProps {
  visible: boolean;
  api: ApiClient;
  point: CustomPinPoint | null;
  /** 지도에서 찍은 지점의 대략적인 위치 설명(주소를 모르면 null). */
  hint?: string | null;
  /**
   * 이름 칸에 미리 채울 이름(2026-12-15).
   *
   * 지도에서 가게·건물 **이름표를 눌러** 이 시트를 열면 그 이름이 들어 있어 한 번에 담을 수 있고,
   * 빈 곳을 눌렀으면 비어 있다. 언제든 고칠 수 있다.
   */
  initialName?: string | null;
  /** 장소와 함께 남길 사진을 못 올렸으면 그 안내 문장(모두 올렸으면 null). */
  onSaved: (place: Place, notice?: string | null) => void;
  onClose: () => void;
}

/**
 * 지도 아무 지점을 내 장소로 저장(#7).
 *
 * 검색·장소 정보가 없는 좌표(팝업, 비밀 스팟, 친구 집)도 이름 한 줄로 저장한다.
 * 좌표는 지도에서 누른 그대로(`coord_accuracy: 'manual'`)이고, 나만 보는 내 지도에만 남는다.
 *
 * 2026-12-15: 이름(필수) + 메모(선택)에 **사진(선택)** 칸을 더했다. 사진은 장소를 만든 뒤
 * `api.addPlacePhoto`로 차례로 올리고, 일부만 실패하면 장소는 그대로 두고 안내만 남긴다.
 */
export function CustomPinSheet({ visible, api, point, hint, initialName, onClose, onSaved }: CustomPinSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom, top } = useSafeAreaInsets();
  /** 키보드가 올라온 뒤 시트가 쓸 수 있는 최대 높이. 노치·상태바 아래로는 올라가지 않는다. */
  const { height: windowHeight } = useWindowDimensions();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (event) =>
      setKeyboardHeight(Math.max(0, Math.round(event.endCoordinates.height))));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  /**
   * 시트가 차지할 수 있는 높이. 키보드가 올라오면 그만큼 줄이고, 남는 내용은 시트 안에서
   * 스크롤한다 — 예전에는 시트가 화면 위로 밀려 첫 입력칸이 상태바 뒤로 잘렸다(IMG_9835).
   */
  const sheetMaxHeight = Math.max(320, windowHeight - keyboardHeight - top - spacing.md);
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  // 아직 올리지 않은 사진(저장할 때 장소에 붙인다). 장소당 한도는 앱 공통 5장.
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  // 열릴 때마다 칸을 새로 시작한다(이름표를 눌러 왔으면 그 이름으로). 닫히면 고른 사진도 지운다.
  useEffect(() => {
    if (!visible) {
      setName('');
      setMemo('');
      setPhotos([]);
      setPicking(false);
      setError(null);
      return;
    }
    setName(pinInitialName(initialName));
    setMemo('');
    setPhotos([]);
    setPicking(false);
    setError(null);
    // 이름표에서 온 이름은 지우지 않고 그대로 둔다 — 바로 '저장'만 누르면 되게.
    const timer = setTimeout(() => {
      if (!pinInitialName(initialName)) inputRef.current?.focus();
    }, 220);
    return () => clearTimeout(timer);
  }, [visible, point?.latitude, point?.longitude, initialName]);

  /** 앨범에서 사진 한 장을 골라 붙인다(아직 서버에 올리지 않는다). */
  const addPhoto = async () => {
    if (picking || saving) return;
    setPicking(true);
    setError(null);
    try {
      const picked = await pickPlacePhoto(loadExpoImagePicker());
      if (picked) setPhotos((current) => (canAddPhoto(0, current.length) ? [...current, picked] : current));
    } catch (failure) {
      setError(failure instanceof PhotoPickError ? failure.message : toUserMessage(failure));
    } finally {
      setPicking(false);
    }
  };

  const save = async () => {
    if (!point || saving) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('장소 이름을 한 줄로 적어 주세요.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const place = await api.createPlace({
        name: trimmed,
        category: '기타',
        note: memo.trim() || null,
        lat: point.latitude,
        lng: point.longitude,
        coord_accuracy: 'manual',
      });
      // 사진은 장소가 생긴 뒤에 붙인다(사진 API가 장소 id를 받는다).
      const upload = photos.length
        ? await uploadPickedPhotos(photos, async (picked) => {
            const result = await api.addPlacePhoto(place.id, {
              data_base64: picked.base64,
              mime: picked.mime,
              width: picked.width,
              height: picked.height,
            });
            return result.photos ?? [];
          })
        : null;
      hapticLight('success');
      setPhotos([]);
      onSaved(
        upload && upload.photos.length
          ? { ...place, photos: upload.photos, photo_count: upload.photos.length }
          : place,
        upload ? pinPhotoNotice(upload.failed, upload.uploaded) : null,
      );
    } catch (failure) {
      setError(toUserMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
      </Animated.View>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboard}
        pointerEvents="box-none"
      >
        <Animated.View
          style={[
            styles.sheet,
            shadow.md,
            // 2026-12-17 IMG_9835: 키보드가 올라오면 시트가 화면 위로 밀려 첫 입력칸이 상태바·노치
            // 뒤로 잘렸다. 화면 높이에서 안전 여백을 뺀 만큼만 차지하고, 넘치는 내용은 시트 안에서
            // 스크롤한다. 위쪽 여백은 노치 아래에서 시작해 제목이 가려지지 않는다.
            { paddingBottom: bottom + spacing.lg, maxHeight: sheetMaxHeight },
            sheetStyle,
          ]}
        >
          <View style={styles.handle} {...panHandlers} />
          <View style={styles.head}>
            <View style={styles.mark}>
              <Ionicons name="pin" size={16} color={colors.onPrimary} />
            </View>
            <View style={styles.headText}>
              <Text kind="display" accessibilityRole="header" style={styles.title}>이 지점에 내 장소 저장</Text>
              <Text style={styles.subtitle} numberOfLines={2}>
                {hint || `${point ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : ''} · 이름은 나만 봐요`}
              </Text>
            </View>
            <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
              <Ionicons name="close" size={20} color={colors.inkSoft} />
            </PressableScale>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.bodyScroll}
            contentContainerStyle={styles.body}
          >
          <TextInput
            ref={inputRef}
            value={name}
            onChangeText={setName}
            placeholder="예: 비밀 스팟, 친구 집, 팝업"
            placeholderTextColor={colors.inkFaint}
            accessibilityLabel="장소 이름"
            maxLength={60}
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            style={styles.input}
          />
          <TextInput
            value={memo}
            onChangeText={setMemo}
            placeholder="메모 (선택) — 왜 담았는지"
            placeholderTextColor={colors.inkFaint}
            accessibilityLabel="메모"
            maxLength={120}
            style={[styles.input, styles.memo]}
          />

          {/* 사진(선택): 장소를 담으면서 사진도 한 장 이상 붙일 수 있다. */}
          <View style={styles.photoHead}>
            <Text kind="tight" style={styles.photoLabel}>사진 (선택)</Text>
            <Text kind="tight" style={styles.photoCount}>{photos.length}/5</Text>
          </View>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.photoRow}
          >
            {photos.map((photo, index) => (
              <View key={`pin-photo-${index}`} style={styles.photoSlot}>
                <AppImage
                  uri={pendingPhotoUri(photo)}
                  style={styles.photoThumb}
                  tintSeed={`pin-photo-${index}`}
                  accessibilityLabel="올릴 사진"
                />
                <Text kind="tight" style={styles.photoBadge}>저장 전</Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={`${index + 1}번째 사진 빼기`}
                  onPress={() => setPhotos((current) => current.filter((_, i) => i !== index))}
                  hitSlop={{ top: 10, right: 10, bottom: 10, left: 10 }}
                  containerStyle={styles.photoRemovePosition}
                  style={styles.photoRemove}
                >
                  <Ionicons name="close" size={16} color={colors.white} />
                </PressableScale>
              </View>
            ))}
            {canAddPhoto(0, photos.length) ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="사진 고르기"
                onPress={() => void addPhoto()}
                disabled={picking || saving}
                style={styles.photoAdd}
              >
                {picking ? (
                  <ActivityIndicator size="small" color={colors.inkSoft} />
                ) : (
                  <>
                    <Ionicons name="camera-outline" size={20} color={colors.inkSoft} />
                    <Text kind="tight" style={styles.photoAddText}>사진</Text>
                  </>
                )}
              </PressableScale>
            ) : null}
          </ScrollView>

          {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
          </ScrollView>

          <Button
            label={photos.length ? `사진 ${photos.length}장과 함께 저장` : '이 지점에 저장'}
            icon="bookmark-outline"
            fullWidth
            loading={saving}
            disabled={saving || picking || !name.trim()}
            onPress={() => void save()}
          />
        </Animated.View>
      </KeyboardAvoidingView>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.overlay },
  keyboard: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  mark: {
    width: 32, height: 32, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  /** 시트 안에서 스크롤되는 부분(이름·메모·사진). 버튼·힌트는 시트 아래에 고정한다. */
  bodyScroll: { flexShrink: 1 },
  body: { gap: spacing.sm, paddingBottom: spacing.xs },
  input: {
    minHeight: 48, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.md, ...typography.body, color: colors.ink,
  },
  memo: { minHeight: 44 },
  photoHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  photoLabel: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.bold },
  photoCount: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, fontVariant: ['tabular-nums'] },
  photoRow: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 2, paddingRight: spacing.sm },
  photoSlot: { width: 72, height: 72 },
  photoThumb: { width: 72, height: 72, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  photoBadge: {
    position: 'absolute', left: 5, bottom: 5,
    ...typography.caption, fontSize: 12, color: colors.ink,
    backgroundColor: colors.surface, paddingHorizontal: 4, paddingVertical: 1,
    borderRadius: 8, borderCurve: 'continuous', overflow: 'hidden',
  },
  photoRemovePosition: { position: 'absolute', top: 4, right: 4 },
  photoRemove: {
    width: 24, height: 24, borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: 'rgba(25,31,40,0.72)', alignItems: 'center', justifyContent: 'center',
  },
  photoAdd: {
    width: 72, height: 72, borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line,
    alignItems: 'center', justifyContent: 'center', gap: 4,
  },
  photoAddText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.medium },
  error: { ...typography.small, color: colors.danger },
  hint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, lineHeight: 16 },
});
