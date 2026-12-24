import {  useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, Animated, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage, type ApiClient } from '../api/client';
import type { MapFolder, MapFolderItem } from '../api/types';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { hapticLight } from '../services/haptics';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { folderColorValue } from '../theme/folderColors';
import { PressableScale } from './PressableScale';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface BulkFolderSheetProps {
  visible: boolean;
  api: ApiClient;
  placeIds: string[];
  onClose: () => void;
  /** 폴더에 담은 뒤(폴더 이름을 돌려준다). */
  onDone: (folderTitle: string) => void;
}

/**
 * 여러 곳을 한 번에 폴더에 담기(#11).
 *
 * 이미 그 폴더에 있는 곳은 서버가 중복 없이 지나간다(멱등). 폴더 목록은 열 때마다 새로 읽는다.
 */
export function BulkFolderSheet({ visible, api, placeIds, onClose, onDone }: BulkFolderSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });
  const [folders, setFolders] = useState<MapFolder<MapFolderItem>[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return undefined;
    let active = true;
    setError(null);
    setFolders(null);
    void api.listFolders().then(({ items }) => {
      if (active) setFolders(items);
    }).catch((failure: unknown) => {
      if (active) setError(toUserMessage(failure));
    });
    return () => { active = false; };
  }, [api, visible]);

  const add = async (folder: MapFolder<MapFolderItem>) => {
    if (busy) return;
    setBusy(folder.id);
    setError(null);
    try {
      await api.addFolderPlaces(folder.id, placeIds);
      hapticLight('success');
      onDone(folder.title);
    } catch (failure) {
      setError(toUserMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
      </Animated.View>
      <Animated.View style={[styles.sheet, shadow.md, { paddingBottom: bottom + spacing.lg }, sheetStyle]}>
        <View style={styles.handle} {...panHandlers} />
        <Text kind="display" accessibilityRole="header" style={styles.title}>{placeIds.length}곳을 어느 폴더에 담을까요?</Text>
        {folders === null ? (
          <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
        ) : folders.length === 0 ? (
          <Text style={styles.empty}>아직 폴더가 없어요</Text>
        ) : (
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {folders.map((folder) => (
              <PressableScale
                key={folder.id}
                accessibilityRole="button"
                accessibilityLabel={`${folder.title} 폴더에 담기`}
                accessibilityState={{ busy: busy === folder.id, disabled: Boolean(busy) }}
                disabled={Boolean(busy)}
                onPress={() => void add(folder)}
                style={styles.row}
              >
                <Ionicons name="folder-outline" size={20} color={folderColorValue(folder.color) ?? colors.accent} />
                <Text style={styles.rowTitle} numberOfLines={1}>{folder.title}</Text>
                <Text kind="tight" style={styles.rowMeta}>{folder.place_count}곳</Text>
                {busy === folder.id ? <ActivityIndicator size="small" color={colors.accent} /> : null}
              </PressableScale>
            ))}
          </ScrollView>
        )}
        {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
        <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
          <Text kind="tight" style={styles.closeText}>닫기</Text>
        </PressableScale>
      </Animated.View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: colors.surface, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs, maxHeight: '70%',
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  title: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  empty: { ...typography.small, color: colors.inkSoft, paddingVertical: spacing.lg },
  list: { marginTop: spacing.xs },
  listContent: { gap: spacing.xs, paddingBottom: spacing.sm },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52,
    paddingHorizontal: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted,
  },
  rowTitle: { ...typography.body, color: colors.ink, flex: 1 },
  rowMeta: { ...typography.caption, color: colors.inkSoft },
  error: { ...typography.small, color: colors.danger },
  close: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  closeText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.bold },
});
