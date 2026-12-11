import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { FolderColor, FolderRole, PlacePhoto } from '../api/types';
import { folderColorValue, radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { collageAspect, collageLayout, folderCollagePhotos, splitBoardColumns } from '../utils/folderBoard';
import { AppImage } from './AppImage';
import { PressableScale } from './PressableScale';

/**
 * 폴더 보드 — 핀터레스트처럼 두 열로 흘러 내리는 사진 카드(2026-12-05 서우 님 선택 2번).
 *
 * 카드마다 담긴 장소의 대표 사진을 최대 3장 콜라주로 얹고, 아래에 이름·색 점·장소 수·
 * '함께' 배지를 둔다. 사진이 없으면 폴더 색을 옅게 깐 블록에 이모지(없으면 폴더 아이콘)를
 * 가운데 둬서 사진 카드와 같은 무게로 보이게 한다.
 *
 * 두 열은 flex 로 반씩 나누고 카드마다 사진 비율을 조금씩 다르게 해서, 높이가 어긋난
 * 보드처럼 보인다(같은 높이의 격자보다 핀터레스트에 가깝다).
 */
export interface FolderBoardCard {
  id: string;
  title: string;
  emoji?: string | null;
  color?: FolderColor | null;
  place_count: number;
  role?: FolderRole | null;
  /** 폴더 상세·목록 응답의 items(장소별 photos). */
  items?: { photos?: Pick<PlacePhoto, 'url'>[] | null }[];
  /** 카드가 사진 목록을 직접 줄 때(공유 폴더 화면 등). */
  photos?: Pick<PlacePhoto, 'url'>[] | null;
  /** 전체 장소처럼 폴더가 아닌 카드. 색 점 대신 북마크 아이콘을 쓴다. */
  bookmark?: boolean;
}

export function FolderBoard({ items, baseUrl = '', onPress, label }: {
  items: FolderBoardCard[];
  baseUrl?: string;
  onPress: (card: FolderBoardCard) => void;
  label?: string;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [left, right] = splitBoardColumns(items.map((card, index) => ({ card, index })));
  return (
    <View style={styles.board} accessibilityLabel={label}>
      {[left, right].map((column, columnIndex) => (
        <View key={columnIndex === 0 ? 'left' : 'right'} style={styles.column}>
          {column.map(({ card, index }) => (
            <FolderBoardTile key={card.id} card={card} index={index} baseUrl={baseUrl}
              aspect={collageAspect(index)} onPress={() => onPress(card)} />
          ))}
        </View>
      ))}
    </View>
  );
}

function FolderBoardTile({ card, index, baseUrl, aspect, onPress }: {
  card: FolderBoardCard;
  index: number;
  baseUrl: string;
  aspect: number;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = folderColorValue(card.color) ?? colors.lineStrong;
  const photos = card.photos?.length
    ? card.photos.slice(0, 3).map((photo) => (/^https?:\/\//i.test(photo.url) || !baseUrl
      ? photo.url
      : `${baseUrl.replace(/\/+$/, '')}${photo.url.startsWith('/') ? '' : '/'}${photo.url}`))
    : folderCollagePhotos(card.items, baseUrl);
  const layout = collageLayout(photos.length);
  const countLabel = `${card.place_count}곳`;
  const memberLabel = card.role === 'editor' ? '함께 담는 폴더' : null;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[card.title, countLabel, memberLabel].filter(Boolean).join(', ')}
      onPress={onPress}
      style={styles.card}
    >
      <View style={[styles.collage, { aspectRatio: 1 / aspect, backgroundColor: tint }]}>
        {layout === 'trio' ? (
          <View style={styles.trio}>
            <AppImage uri={photos[0] ?? ''} style={styles.trioMain} />
            <View style={styles.trioSide}>
              <AppImage uri={photos[1] ?? ''} style={styles.trioSmall} />
              <AppImage uri={photos[2] ?? ''} style={styles.trioSmall} />
            </View>
          </View>
        ) : layout === 'duo' ? (
          <View style={styles.row}>
            <AppImage uri={photos[0] ?? ''} style={styles.half} />
            <AppImage uri={photos[1] ?? ''} style={styles.half} />
          </View>
        ) : layout === 'single' ? (
          <AppImage uri={photos[0] ?? ''} style={styles.fill} accessibilityLabel={`${card.title} 사진`} />
        ) : (
          <View style={styles.placeholder} accessibilityLabel={`${card.title} 사진 없음`}>
            <View style={styles.placeholderWash} />
            {card.emoji
              ? <Text style={styles.placeholderEmoji} accessible={false} allowFontScaling={false}>{card.emoji}</Text>
              : <Ionicons name={card.bookmark ? 'bookmark' : 'folder-open-outline'} size={28} color={colors.inkFaint} />}
          </View>
        )}
        {card.emoji && layout !== 'empty' ? (
          <View style={styles.emojiBadge} pointerEvents="none">
            <Text style={styles.emojiBadgeText} allowFontScaling={false}>{card.emoji}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.meta}>
        <View style={styles.titleRow}>
          {card.bookmark ? (
            <Ionicons name="bookmark" size={12} color={colors.accentIcon} />
          ) : (
            <View style={[styles.dot, { backgroundColor: tint }]} />
          )}
          <Text style={styles.title} numberOfLines={1}>{card.title}</Text>
        </View>
        <View style={styles.subRow}>
          <Text style={styles.count}>{countLabel}</Text>
          {memberLabel ? <Text style={styles.badge}>함께</Text> : null}
        </View>
      </View>
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  board: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  column: { flex: 1, minWidth: 0, gap: spacing.md },
  card: { borderRadius: radius.md, backgroundColor: colors.card, overflow: 'hidden' },
  collage: { width: '100%', overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  row: { flexDirection: 'row', gap: 2, flex: 1 },
  half: { flex: 1, height: '100%', backgroundColor: colors.surfaceMuted },
  trio: { flexDirection: 'row', gap: 2, flex: 1 },
  trioMain: { flex: 2, height: '100%', backgroundColor: colors.surfaceMuted },
  trioSide: { flex: 1, gap: 2 },
  trioSmall: { flex: 1, width: '100%', backgroundColor: colors.surfaceMuted },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // 사진이 없을 때 폴더 색을 바탕색(낮 흰색·밤 차콜)으로 덮어 옅은 색감 블록으로 만든다.
  // 흰색을 고정하면 밤 보드에서 타일만 새하얗게 발광했다(A-5).
  placeholderWash: { ...StyleSheet.absoluteFill, backgroundColor: colors.bg, opacity: 0.78 },
  placeholderEmoji: { fontSize: 34 },
  emojiBadge: {
    position: 'absolute', top: 6, left: 6, width: 24, height: 24, borderRadius: 12,
    backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
    alignItems: 'center', justifyContent: 'center',
  },
  emojiBadgeText: { fontSize: 13 },
  meta: { paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { ...typography.small, color: colors.ink, fontWeight: '600', flexShrink: 1 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 14 },
  count: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  badge: {
    ...typography.micro, color: colors.accentDark, backgroundColor: colors.accentSoft,
    paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.sm, overflow: 'hidden', fontWeight: '700',
  },
});
