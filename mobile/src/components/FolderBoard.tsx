import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import type { FolderColor, FolderRole, PlacePhoto } from '../api/types';
import { folderColorValue, radius, shadow, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { collageAspect, collageLayout, folderCollagePhotos, splitBoardColumns } from '../utils/folderBoard';
import { AppImage } from './AppImage';
import { PressableScale } from './PressableScale';

/**
 * 폴더 보드 — 쏙핀의 'SSOK 목록' 카드(2026-12-12 개편).
 *
 * [폴더 사진 콜라주] 아래에 [색 점 + 이름] / [담긴 곳 한 줄] / [N개 장소 + 함께·공유 칩]을 둔다.
 * 2026-12-05 에 고른 두 열 보드는 그대로 두되, 회색 상자 대신 **흰 카드 + 헤어라인 테두리**로 바꿔
 * 쏙핀 목록처럼 정돈된 인상을 냈다. 사진이 없으면 폴더 색을 옅게 깐 블록에 이모지(없으면 아이콘)를
 * 가운데 두어 사진 카드와 같은 무게로 보이게 한다.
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
  items?: { name?: string | null; photos?: Pick<PlacePhoto, 'url'>[] | null }[] | null;
  /** 카드가 사진 목록을 직접 줄 때(공유 폴더 화면 등). */
  photos?: Pick<PlacePhoto, 'url'>[] | null;
  /** 전체 장소처럼 폴더가 아닌 카드. 색 점 대신 북마크 아이콘을 쓴다. */
  bookmark?: boolean;
}

/** 담긴 장소 이름 두 개로 한 줄 부제를 만든다(쏙핀의 '꼭 가보고 싶은 장소' 자리). */
export function folderCardSubtitle(card: FolderBoardCard): string | null {
  const names = (card.items ?? [])
    .map((item) => item.name?.trim())
    .filter((name): name is string => Boolean(name));
  if (!names.length) return null;
  const head = names.slice(0, 2).join(' · ');
  const rest = card.place_count - Math.min(names.length, 2);
  return rest > 0 ? `${head} 외 ${rest}곳` : head;
}

export function FolderBoard({ items, baseUrl = '', onPress, onShare, label }: {
  items: FolderBoardCard[];
  baseUrl?: string;
  onPress: (card: FolderBoardCard) => void;
  /** 공유 칩을 그릴 때만 준다(공유 링크를 만들 수 있는 화면). */
  onShare?: (card: FolderBoardCard) => void;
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
              aspect={collageAspect(index)} onPress={() => onPress(card)}
              onShare={onShare ? () => onShare(card) : undefined} />
          ))}
        </View>
      ))}
    </View>
  );
}

function FolderBoardTile({ card, index, baseUrl, aspect, onPress, onShare }: {
  card: FolderBoardCard;
  index: number;
  baseUrl: string;
  aspect: number;
  onPress: () => void;
  onShare?: () => void;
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
  const countLabel = `${card.place_count}개 장소`;
  const memberLabel = card.role === 'editor' ? '함께 담는 폴더' : null;
  const subtitle = folderCardSubtitle(card);

  return (
    <View style={styles.card}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={[card.title, countLabel, memberLabel, subtitle].filter(Boolean).join(', ')}
        onPress={onPress}
        intensity="card"
        hapticKind="soft"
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
          {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
      </PressableScale>

      <View style={styles.footerRow}>
        <Text kind="tight" style={styles.count}>{countLabel}</Text>
        {memberLabel ? <Text kind="tight" style={styles.badge}>함께</Text> : null}
        {onShare ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${card.title} 폴더 공유`}
            onPress={onShare}
            hitSlop={6}
            intensity="chip"
            style={styles.shareChip}
          >
            <Ionicons name="paper-plane-outline" size={11} color={colors.accentDark} />
            <Text kind="tight" style={styles.shareText}>공유</Text>
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  board: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  column: { flex: 1, minWidth: 0, gap: spacing.md },
  // 쏙핀 'SSOK 목록' 카드: 흰 면 + 헤어라인 테두리 + 둥근 모서리(20px) + 아주 얕은 그늘(2026-12-20 시안).
  card: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: 'hidden',
    ...shadow.card,
  },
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
  placeholderEmoji: { fontSize: 36 },
  emojiBadge: {
    position: 'absolute', top: 8, left: 8, width: 26, height: 26, borderRadius: 13,
    backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
    alignItems: 'center', justifyContent: 'center',
  },
  emojiBadgeText: { fontSize: 14 },
  meta: { paddingHorizontal: 12, paddingTop: 10, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { ...typography.small, color: colors.ink, fontWeight: '700', letterSpacing: -0.3, fontSize: 14.5, lineHeight: 20, flexShrink: 1 },
  subtitle: { ...typography.micro, color: colors.inkFaint, fontWeight: '500', fontSize: 11.5, lineHeight: 15 },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingBottom: 11, paddingTop: 7 },
  count: { ...typography.micro, color: colors.inkSoft, fontWeight: '700', fontSize: 11.5, lineHeight: 15 },
  badge: {
    ...typography.micro, color: colors.accentDark, backgroundColor: colors.accentSoft,
    paddingHorizontal: 6, paddingVertical: 3, borderRadius: radius.pill, overflow: 'hidden',
    fontWeight: '700', fontSize: 10.5, lineHeight: 12,
  },
  // 2026-12-20 시안: `공유` 칩은 흰 바탕 + 헤어라인 알약(함께 칩과 구분).
  shareChip: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  shareText: { ...typography.micro, color: colors.accentDark, fontWeight: '700', fontSize: 10.5, lineHeight: 12 },
});
