import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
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

import type { Place } from '../api/types';
import { AppImage } from './AppImage';
import { AppText as Text } from './AppText';
import { Button } from './Button';
import { categoryIcon } from './PlaceCard';
import { PressableScale } from './PressableScale';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import { motion as motionTokens, radius, shadow, spacing, touchSize, typography, fontFamily } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { PHOTO_LIST_WIDTH, photoUri, primaryPhoto } from '../utils/photos';
import { AppDialogLayer } from './AppDialog';

import { STANDARD_EASING } from '../theme/easing';

export interface PartyAddSheetProps {
  /** 내가 저장한 장소(이미 받아 둔 목록 — 새 요청 없이 바로 뜬다). */
  places: Place[];
  /** 이미 파티에 올라간 가게 이름 — 중복으로 담지 않게 표시만 한다. */
  already: Set<string>;
  baseUrl: string;
  /** 체크한 곳을 한 번에 올린다. 성공하면 닫힌다. */
  onAdd: (places: Place[]) => Promise<void>;
  onClose: () => void;
}

/**
 * 파티에 내 맛집 담기(2026-12-14).
 *
 * 별도 화면·검색 요청 없이 **이미 받아 둔 내 장소 목록**을 그대로 띄우고, 체크한 곳을
 * 한 번에 올린다. 이름으로 바로 거를 수 있고, 이미 파티에 있는 곳은 `이미 담김`으로 잠근다.
 */
export function PartyAddSheet({ places, already, baseUrl, onAdd, onClose }: PartyAddSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const motion = useMotionSettings();
  const progress = useRef(new Animated.Value(0)).current;
  const leaving = useRef(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!motion.animated) {
      // 모션을 꺼 둔 사용자에게도 시트는 그대로 보인다(투명도 0으로 남지 않게).
      progress.setValue(1);
      return undefined;
    }
    const opening = Animated.timing(progress, {
      toValue: 1,
      duration: motionTokens.sheet,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    opening.start();
    return () => opening.stop();
  }, [motion.animated, progress]);

  const dismiss = () => {
    if (leaving.current || busy) return;
    leaving.current = true;
    if (!motion.animated) {
      onClose();
      return;
    }
    Animated.timing(progress, {
      toValue: 0,
      duration: motionTokens.sheetClose,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onClose();
    });
  };

  const rows = useMemo(() => {
    const needle = query.trim();
    const usable = places.filter((place) => !place.is_sample);
    if (!needle) return usable;
    return usable.filter((place) => place.name.includes(needle) || (place.region ?? '').includes(needle));
  }, [places, query]);

  const picked = rows.filter((place) => selected.has(place.id) && !already.has(place.name));

  async function submit() {
    if (busy || picked.length === 0) return;
    setBusy(true);
    hapticLight('tap');
    try {
      await onAdd(picked);
      leaving.current = true;
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={dismiss} statusBarTranslucent>
      <View style={styles.overlay}>
        <Animated.View style={[styles.backdrop, { opacity: progress }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} accessibilityRole="button" accessibilityLabel="닫기" />
        </Animated.View>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Animated.View
            style={[
              styles.sheet,
              { maxHeight: Math.round(height * 0.82), paddingBottom: insets.bottom + spacing.md },
              {
                opacity: progress,
                transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
              },
            ]}
          >
            <View style={styles.handle} accessibilityElementsHidden importantForAccessibility="no" />
            <View style={styles.header}>
              <View style={styles.titleBox}>
                <Text accessibilityRole="header" style={styles.title}>내 맛집 담기</Text>
              </View>
              <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={dismiss} style={styles.close}>
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </PressableScale>
            </View>

            <View style={styles.search}>
              <Ionicons name="search" size={16} color={colors.inkFaint} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="가게 검색"
                placeholderTextColor={colors.inkFaint}
                style={styles.searchInput}
                returnKeyType="search"
                autoCorrect={false}
              />
              {query ? (
                <PressableScale accessibilityRole="button" accessibilityLabel="검색어 지우기" onPress={() => setQuery('')} hitSlop={8}>
                  <Ionicons name="close-circle" size={16} color={colors.inkFaint} />
                </PressableScale>
              ) : null}
            </View>

            <ScrollView
              style={styles.list}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {rows.length === 0 ? (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>{places.length === 0 ? '지도에 담은 곳이 없어요' : '다른 이름으로 찾아보세요'}</Text>
                </View>
              ) : null}
              {rows.map((place) => {
                const saved = already.has(place.name);
                const on = selected.has(place.id);
                const photo = primaryPhoto(place.photos);
                return (
                  <PressableScale
                    key={place.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on, disabled: saved }}
                    accessibilityLabel={saved ? `${place.name}, 이미 담김` : `${place.name} 담기`}
                    disabled={saved}
                    onPress={() => {
                      hapticLight('select');
                      setSelected((current) => {
                        const next = new Set(current);
                        if (next.has(place.id)) next.delete(place.id);
                        else next.add(place.id);
                        return next;
                      });
                    }}
                    style={[styles.row, on ? styles.rowOn : null, saved ? styles.rowOff : null]}
                  >
                    <View style={[styles.check, on ? styles.checkOn : null]}>
                      {on ? <Ionicons name="checkmark" size={16} color={colors.onPrimary} /> : null}
                    </View>
                    {photo ? (
                      <AppImage uri={photoUri(baseUrl, photo, { width: PHOTO_LIST_WIDTH })} style={styles.thumb} accessibilityLabel={`${place.name} 사진`} />
                    ) : (
                      <View style={[styles.thumb, styles.thumbIcon]}>
                        <Ionicons name={categoryIcon(place.category)} size={20} color={colors.inkSoft} />
                      </View>
                    )}
                    <View style={styles.rowText}>
                      <Text style={styles.rowName} numberOfLines={1}>{place.name}</Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {[place.category, place.region].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    {saved ? <Text style={styles.saved}>이미 담김</Text> : null}
                  </PressableScale>
                );
              })}
            </ScrollView>

            <View style={styles.footer}>
              <Button
                label={busy ? '올리는 중…' : picked.length > 0 ? `${picked.length}곳 담기` : '담을 곳을 체크해 주세요'}
                icon={busy ? null : 'add'}
                disabled={picked.length === 0 || busy}
                loading={busy}
                onPress={() => void submit()}
                fullWidth
              />
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      <AppDialogLayer />
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    ...shadow.md,
  },
  // 손잡이: 시트를 끌어 내릴 수 있다는 신호(쏙핀·토스와 같은 한 줄).
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2, borderCurve: 'continuous',
    backgroundColor: colors.lineStrong,
    marginBottom: spacing.xs,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  titleBox: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  close: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: touchSize,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  searchInput: { flex: 1, minWidth: 0, ...typography.body, color: colors.ink, paddingVertical: spacing.sm },
  list: { flexGrow: 0 },
  listContent: { paddingVertical: spacing.xs, gap: spacing.xs },
  empty: { paddingVertical: spacing.xl, alignItems: 'center', gap: spacing.xs },
  emptyTitle: { ...typography.heading, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft },
  row: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  rowOn: { backgroundColor: colors.peanutSoft },
  rowOff: { opacity: 0.55 },
  check: {
    width: 24,
    height: 24,
    borderRadius: radius.chip, borderCurve: 'continuous',
    borderWidth: 1.5,
    borderColor: colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  thumb: { width: 44, height: 44, borderRadius: radius.chip, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  thumbIcon: { alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  rowName: { ...typography.body, fontFamily: fontFamily.medium, color: colors.ink },
  rowMeta: { ...typography.caption, fontFamily: fontFamily.regular, color: colors.inkFaint },
  saved: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.bold },
  footer: { paddingTop: spacing.xs },
});
