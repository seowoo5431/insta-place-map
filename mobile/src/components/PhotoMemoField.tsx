import {  useState, useMemo } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import { AppImage } from './AppImage';
import { Field } from './Field';
import { PhotoViewer, type ViewerPhoto } from './PhotoViewer';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PHOTO_DETAIL_WIDTH, PHOTO_LIST_WIDTH, canAddPhoto, pendingPhotoUri, photoUri } from '../utils/photos';

export interface PhotoMemoFieldProps {
  /** 서버에 저장된 사진. */
  photos?: PlacePhoto[];
  /** 아직 올리지 않은 사진(저장 화면에서 함께 고른 것). */
  pending?: PickedPhoto[];
  /** 서버 주소(`api.baseUrl`). 저장된 사진 썸네일을 열 때 쓴다. */
  baseUrl: string;
  note: string;
  onChangeNote: (value: string) => void;
  /** 한줄 메모 입력을 함께 보여 줄지. 상세 화면처럼 메모 칸이 따로 있으면 끈다. */
  showNote?: boolean;
  largePhotos?: boolean;
  /** 사진 묶음 이름. 기본은 '내 사진'(큰 사진)·'사진'. */
  label?: string;
  onAdd: () => void;
  onRemoveSaved?: (photo: PlacePhoto) => void;
  onRemovePending?: (index: number) => void;
  picking?: boolean;
  noteError?: string | null;
  /** 사진을 고를 수 없는 상태(로그아웃·업로드 중)면 안내만 보여 준다. */
  addDisabled?: boolean;
  hint?: string | null;
}

/**
 * 음식·분위기 사진 + 한줄 메모 (핀맵 리뷰 보완).
 *
 * 저장 화면과 상세 화면이 같은 모양을 쓴다. 사진은 가로 썸네일 줄, 그 아래 한줄 메모.
 * 사진은 장소당 5장까지이고, 저장 전에는 미리보기만 보여 준다.
 */
export function PhotoMemoField({
  photos = [],
  pending = [],
  baseUrl,
  note,
  onChangeNote,
  showNote = true,
  largePhotos = false,
  label,
  onAdd,
  onRemoveSaved,
  onRemovePending,
  picking = false,
  noteError = null,
  addDisabled = false,
  hint = null,
}: PhotoMemoFieldProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [galleryWidth, setGalleryWidth] = useState(0);
  // 전체화면 사진 보기(#42). 저장된 사진은 원본, 아직 올리지 않은 사진은 기기 사진.
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerPhotos, setViewerPhotos] = useState<ViewerPhoto[]>([]);
  const savedCount = photos.length;
  const addable = canAddPhoto(savedCount, pending.length) && !addDisabled;
  const photoSize = largePhotos && galleryWidth > 0 ? { width: galleryWidth, height: 184 } : styles.largeThumb;
  const openViewer = (photoId: string) => {
    const gallery: ViewerPhoto[] = [
      ...photos.map((photo) => ({
        id: photo.id,
        uri: photoUri(baseUrl, photo, { width: PHOTO_DETAIL_WIDTH }),
        caption: photo.caption,
        kind: photo.kind,
        created_at: photo.created_at,
      })),
      ...pending.map((photo, index) => ({
        id: `pending-${index}`,
        uri: pendingPhotoUri(photo),
        caption: '저장 전 사진',
        kind: 'place' as const,
      })),
    ];
    const start = gallery.findIndex((photo) => photo.id === photoId);
    if (start < 0) return;
    setViewerPhotos(gallery);
    setViewerIndex(start);
    setViewerOpen(true);
  };

  return (
    <View style={styles.wrap} onLayout={largePhotos ? (event) => setGalleryWidth(event.nativeEvent.layout.width) : undefined}>
      <View style={styles.head}>
        <Text style={styles.label}>{label ?? (largePhotos ? '내 사진' : '사진')}</Text>
        {largePhotos && addable ? (
          <PressableScale accessibilityRole="button" accessibilityLabel="사진 추가" onPress={onAdd} disabled={picking}
            /* 9차 B: 보이는 높이 36px — 위아래 hitSlop 으로 44pt 터치 영역을 채운다. */
            hitSlop={{ top: 4, bottom: 4 }} style={styles.addInline}>
            {picking ? <ActivityIndicator size="small" color={colors.inkSoft} /> : <Text style={styles.addText}>사진 추가</Text>}
          </PressableScale>
        ) : !largePhotos ? <Text style={styles.count}>{savedCount + pending.length}/5</Text> : null}
      </View>
      {(!largePhotos || savedCount + pending.length > 0) ? <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {photos.map((photo) => (
          <View key={photo.id} style={[styles.thumbWrap, largePhotos ? photoSize : null]}>
            <SavedPhoto uri={photoUri(baseUrl, photo, { width: largePhotos ? PHOTO_DETAIL_WIDTH : PHOTO_LIST_WIDTH })} label={photo.caption || '장소 사진'} large={largePhotos}
              seed={photo.id} onOpen={() => openViewer(photo.id)} />
            {onRemoveSaved ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="사진 지우기"
                onPress={() => onRemoveSaved(photo)}
                hitSlop={{ top: 11, right: 11, bottom: 11, left: 11 }}
                containerStyle={styles.removePosition}
                style={styles.remove}
              >
                <Ionicons name="close" size={16} color={colors.white} />
              </PressableScale>
            ) : null}
          </View>
        ))}
        {pending.map((photo, index) => (
          <View key={`pending-${index}`} style={styles.thumbWrap}>
            <PressableScale accessibilityRole="button" accessibilityLabel="올릴 사진 크게 보기"
              onPress={() => openViewer(`pending-${index}`)} containerStyle={StyleSheet.absoluteFill}>
              <AppImage uri={pendingPhotoUri(photo)} style={styles.thumb} tintSeed={`pending-${index}`} accessibilityLabel="올릴 사진" />
            </PressableScale>
            <Text style={styles.pendingBadge}>저장 전</Text>
            {onRemovePending ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="올릴 사진 빼기"
                onPress={() => onRemovePending(index)}
                hitSlop={{ top: 11, right: 11, bottom: 11, left: 11 }}
                containerStyle={styles.removePosition}
                style={styles.remove}
              >
                <Ionicons name="close" size={16} color={colors.white} />
              </PressableScale>
            ) : null}
          </View>
        ))}
        {addable && !largePhotos ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="사진 붙이기"
            onPress={onAdd}
            style={styles.add}
          >
            {picking ? (
              <ActivityIndicator size="small" color={colors.inkSoft} />
            ) : (
              <>
                <Ionicons name="camera-outline" size={20} color={colors.inkSoft} />
                <Text style={styles.addText}>사진</Text>
              </>
            )}
          </PressableScale>
        ) : null}
      </ScrollView> : null}

      <PhotoViewer
        visible={viewerOpen}
        photos={viewerPhotos}
        initialIndex={viewerIndex}
        onClose={() => setViewerOpen(false)}
        filePrefix="ttangkong-photo"
      />

      {showNote ? (
        <Field
          label="한줄 메모"
          value={note}
          onChangeText={onChangeNote}
          placeholder="웨이팅 20분 · 시그니처 팡도르"
          maxLength={200}
          error={noteError}
          hint={hint}
        />
      ) : hint ? (
        <Text style={styles.noteHint}>{hint}</Text>
      ) : null}
    </View>
  );
}

function SavedPhoto({ uri, label, large, seed, onOpen }: {
  uri: string; label: string; large: boolean; seed: string; onOpen: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`${label} 크게 보기`} onPress={onOpen}
      containerStyle={StyleSheet.absoluteFill}>
      <AppImage uri={uri} style={[styles.thumb, large && styles.fillPhoto]} tintSeed={seed} accessibilityLabel={label} />
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  largeThumb: { width: 208, height: 144 },
  wrap: { gap: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.bold },
  count: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 2, paddingRight: spacing.sm },
  thumbWrap: { width: 84, height: 84 },
  thumb: { width: 84, height: 84, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  fillPhoto: { width: '100%', height: '100%' },
  photoFallback: { alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  pendingBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    ...typography.caption,
    fontSize: 12,
    color: colors.ink,
    backgroundColor: colors.surface,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 8, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  removePosition: { position: 'absolute', top: 4, right: 4 },
  remove: {
    width: 24,
    height: 24,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: 'rgba(25,31,40,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  add: {
    width: 84,
    height: 84,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  addText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.medium },
  addInline: { minHeight: 36, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  noteHint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
});
