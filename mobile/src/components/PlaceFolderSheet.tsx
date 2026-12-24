import {  useEffect, useRef, useState, useMemo } from 'react';
import { ActivityIndicator, Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage, type ApiClient } from '../api/client';
import type { MapFolder, MapFolderItem, Place } from '../api/types';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { motion as motionTokens, radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { Button } from './Button';
import { Field } from './Field';
import { PressableScale } from './PressableScale';
import { AppDialogLayer } from './AppDialog';

import { STANDARD_EASING } from '../theme/easing';
import { AppText as Text } from './AppText';

interface Props {
  api: ApiClient;
  place: Pick<Place, 'id' | 'name'>;
  onClose: () => void;
  onChanged: () => void;
}

export function PlaceFolderSheet({ api, place, onClose, onChanged }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const motion = useMotionSettings();
  const progress = useRef(new Animated.Value(0)).current;
  const leaving = useRef(false);
  const [folders, setFolders] = useState<MapFolder<MapFolderItem>[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [newTitle, setNewTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!motion.animated) return;
    const opening = Animated.timing(progress, {
      toValue: 1, duration: motionTokens.sheet, easing: STANDARD_EASING, useNativeDriver: true,
    });
    opening.start();
    return () => opening.stop();
  }, [motion.animated, progress]);

  useEffect(() => {
    let current = true;
    setError(null);
    void api.listFolders().then(({ items }) => {
      if (!current) return;
      setFolders(items);
      setSelected(new Set(items.filter((folder) => folder.place_ids.includes(place.id)).map((folder) => folder.id)));
    }).catch((failure: unknown) => { if (current) setError(toUserMessage(failure)); });
    return () => { current = false; };
  }, [api, place.id, retry]);

  const changes = folders?.filter((folder) => folder.place_ids.includes(place.id) !== selected.has(folder.id)) ?? [];
  const dismiss = () => {
    if (leaving.current) return;
    leaving.current = true;
    if (!motion.animated) { onClose(); return; }
    Animated.timing(progress, {
      toValue: 0, duration: motionTokens.sheetClose, easing: STANDARD_EASING, useNativeDriver: true,
    }).start(({ finished }) => { if (finished) onClose(); });
  };
  const close = () => { if (!locked.current) dismiss(); };

  async function createFolder() {
    const title = newTitle?.trim();
    if (!title || locked.current || leaving.current) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      const folder = await api.createFolder({ title });
      setFolders((current) => [folder, ...(current ?? [])]);
      setSelected((current) => new Set(current).add(folder.id));
      setNewTitle(null);
      onChanged();
    } catch (failure) {
      setError(toUserMessage(failure));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (locked.current || leaving.current) return;
    if (!changes.length) { close(); return; }
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      // 성공한 폴더부터 기준 상태를 갱신한다. 일부가 실패하면 재시도 때 남은 변경만 보낸다.
      for (const folder of changes) {
        const updated = selected.has(folder.id)
          ? await api.addFolderPlaces(folder.id, { place_id: place.id })
          : await api.removeFolderPlace(folder.id, place.id);
        setFolders((current) => current?.map((item) => item.id === updated.id ? updated : item) ?? null);
        onChanged();
      }
      dismiss();
    } catch (failure) {
      setError(toUserMessage(failure));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function toggle(id: string) {
    if (locked.current || leaving.current) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Modal transparent visible animationType="none" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Animated.View style={[styles.backdrop, motion.animated && { opacity: progress }]}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
        </Animated.View>
        <Animated.View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: Math.max(bottom, spacing.md) },
          motion.animated && { transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [height * 0.86, 0] }) }] }]}>
          <View style={styles.header}>
            <View style={styles.titleBlock}>
              <Text kind="display" accessibilityRole="header" style={styles.title}>폴더에 담기</Text>
              <Text style={styles.subtitle} numberOfLines={2}>{place.name}</Text>
            </View>
            <PressableScale accessibilityRole="button" accessibilityLabel="폴더 선택 닫기" disabled={busy}
              onPress={close} style={styles.close}>
              <Ionicons name="close" size={20} color={colors.ink} />
            </PressableScale>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            {folders === null && !error ? <ActivityIndicator accessibilityLabel="폴더 불러오는 중" /> : null}
            {folders === null && error ? <Button label="다시 불러오기" variant="secondary" onPress={() => setRetry((value) => value + 1)} /> : null}
            {folders?.map((folder) => {
              const checked = selected.has(folder.id);
              return (
                <PressableScale key={folder.id} accessibilityRole="checkbox" accessibilityLabel={folder.title}
                  accessibilityState={{ checked, disabled: busy }} disabled={busy}
                  onPress={() => toggle(folder.id)} style={[styles.row, checked && styles.checkedRow]}>
                  <Ionicons name="folder-outline" size={20} color={colors.accent} />
                  <Text style={styles.folderName}>{folder.title}</Text>
                  <Ionicons name={checked ? 'checkmark-circle' : 'ellipse-outline'} size={20}
                    color={checked ? colors.accent : colors.inkSoft} />
                </PressableScale>
              );
            })}
            {folders && newTitle === null ? (
              <Button label="새 폴더 만들기" icon="add" variant="ghost" disabled={busy} onPress={() => setNewTitle('')} />
            ) : null}
            {newTitle !== null ? (
              <View style={styles.content}>
                <Field label="폴더 이름" value={newTitle} onChangeText={setNewTitle} maxLength={40} editable={!busy} />
                <Button label="폴더 만들기" variant="secondary" loading={busy} disabled={!newTitle.trim()} onPress={() => void createFolder()} />
                {/* 만들기를 그만두고 싶을 때: 예전에는 폼을 닫을 방법이 시트 전체를 닫는 것뿐이었다. */}
                <Button label="취소" variant="ghost" size="sm" disabled={busy} onPress={() => setNewTitle(null)} />
              </View>
            ) : null}
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          </ScrollView>
          {folders && newTitle === null ? <Button label="완료" loading={busy}
            onPress={() => void save()} fullWidth /> : null}
        </Animated.View>
      </KeyboardAvoidingView>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      <AppDialogLayer />
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '86%', padding: spacing.lg, gap: spacing.md, backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  titleBlock: { flex: 1, gap: spacing.xs },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.body, color: colors.inkSoft },
  close: { width: 44, height: 44, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  content: { gap: spacing.sm },
  row: { minHeight: 52, padding: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  checkedRow: { backgroundColor: colors.peanutSoft },
  folderName: { flex: 1, ...typography.body, color: colors.ink },
  error: { ...typography.small, color: colors.danger },
});
