import { useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import { Field } from './Field';
import { PressableScale } from './PressableScale';
import { colors, radius, spacing, typography } from '../theme';
import { canAddPhoto, pendingPhotoUri, photoUri } from '../utils/photos';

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
  const [galleryWidth, setGalleryWidth] = useState(0);
  const savedCount = photos.length;
  const addable = canAddPhoto(savedCount, pending.length) && !addDisabled;
  const photoSize = largePhotos && galleryWidth > 0 ? { width: galleryWidth, height: 182 } : styles.largeThumb;

  return (
    <View style={styles.wrap} onLayout={largePhotos ? (event) => setGalleryWidth(event.nativeEvent.layout.width) : undefined}>
      <View style={styles.head}>
        <Text style={styles.label}>{label ?? (largePhotos ? '내 사진' : '사진')}</Text>
        {largePhotos && addable ? (
          <PressableScale accessibilityRole="button" accessibilityLabel="사진 추가" onPress={onAdd} disabled={picking} style={styles.addInline}>
            {picking ? <ActivityIndicator size="small" color={colors.inkSoft} /> : <Text style={styles.addText}>사진 추가</Text>}
          </PressableScale>
        ) : !largePhotos ? <Text style={styles.count}>{savedCount + pending.length}/5</Text> : null}
      </View>
      {(!largePhotos || savedCount + pending.length > 0) ? <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {photos.map((photo) => (
          <View key={photo.id} style={[styles.thumbWrap, largePhotos ? photoSize : null]}>
            <SavedPhoto uri={photoUri(baseUrl, photo)} label={photo.caption || '장소 사진'} large={largePhotos} />
            {onRemoveSaved ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="사진 지우기"
                onPress={() => onRemoveSaved(photo)}
                hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                containerStyle={styles.removePosition}
                style={styles.remove}
              >
                <Ionicons name="close" size={12} color={colors.white} />
              </PressableScale>
            ) : null}
          </View>
        ))}
        {pending.map((photo, index) => (
          <View key={`pending-${index}`} style={styles.thumbWrap}>
            <Image source={{ uri: pendingPhotoUri(photo) }} style={styles.thumb} accessibilityLabel="올릴 사진" />
            <Text style={styles.pendingBadge}>저장 전</Text>
            {onRemovePending ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="올릴 사진 빼기"
                onPress={() => onRemovePending(index)}
                hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                containerStyle={styles.removePosition}
                style={styles.remove}
              >
                <Ionicons name="close" size={12} color={colors.white} />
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

      {showNote ? (
        <Field
          label="한줄 메모"
          value={note}
          onChangeText={onChangeNote}
          placeholder="웨이팅 20분 · 시그니처 팡도르"
          maxLength={200}
          error={noteError}
          hint={hint ?? '왜 저장했는지 한 줄로 남겨 두면 목록에서 바로 기억나요.'}
        />
      ) : hint ? (
        <Text style={styles.noteHint}>{hint}</Text>
      ) : null}
    </View>
  );
}

function SavedPhoto({ uri, label, large }: { uri: string; label: string; large: boolean }) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const style = [styles.thumb, large && styles.fillPhoto];
  return failedUri === uri ? (
    <PressableScale accessibilityRole="button" onPress={() => setFailedUri(null)} style={[style, styles.photoFallback]}>
      <Ionicons name="reload" size={17} color={colors.inkSoft} />
      <Text style={styles.addText}>사진 다시 불러오기</Text>
    </PressableScale>
  ) : <Image source={{ uri }} style={style} accessibilityLabel={label} onError={() => setFailedUri(uri)} />;
}

const styles = StyleSheet.create({
  largeThumb: { width: 208, height: 144 },
  wrap: { gap: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...typography.small, color: colors.inkSoft, fontWeight: '700' },
  count: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  row: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 2, paddingRight: spacing.sm },
  thumbWrap: { width: 84, height: 84 },
  thumb: { width: 84, height: 84, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  fillPhoto: { width: '100%', height: '100%' },
  photoFallback: { alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  pendingBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    ...typography.micro,
    fontSize: 9,
    color: colors.ink,
    backgroundColor: 'rgba(255,255,255,0.9)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  removePosition: { position: 'absolute', top: 4, right: 4 },
  remove: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(25,31,40,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  add: {
    width: 84,
    height: 84,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  addText: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  addInline: { minHeight: 36, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  noteHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
});
