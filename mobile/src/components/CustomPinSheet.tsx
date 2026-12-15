import {  useEffect, useRef, useState, type ComponentRef, useMemo } from 'react';
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage, type ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { hapticLight } from '../services/haptics';
import { radius, shadow, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { Button } from './Button';
import { PressableScale } from './PressableScale';
import { AppDialogLayer } from './AppDialog';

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
  onClose: () => void;
  onSaved: (place: Place) => void;
}

/**
 * 지도 아무 지점을 내 장소로 저장(#7).
 *
 * 검색·장소 정보가 없는 좌표(팝업, 비밀 스팟, 친구 집)도 이름 한 줄로 저장한다.
 * 좌표는 지도에서 누른 그대로(`coord_accuracy: 'manual'`)이고, 나만 보는 내 지도에만 남는다.
 */
export function CustomPinSheet({ visible, api, point, hint, onClose, onSaved }: CustomPinSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (!visible) return;
    setName('');
    setMemo('');
    setError(null);
    const timer = setTimeout(() => inputRef.current?.focus(), 220);
    return () => clearTimeout(timer);
  }, [visible, point?.latitude, point?.longitude]);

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
      hapticLight('success');
      onSaved(place);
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
        <Animated.View style={[styles.sheet, shadow.floating, { paddingBottom: bottom + spacing.lg }, sheetStyle]}>
          <View style={styles.handle} {...panHandlers} />
          <View style={styles.head}>
            <View style={styles.mark}>
              <Ionicons name="pin" size={17} color={colors.onPrimary} />
            </View>
            <View style={styles.headText}>
              <Text accessibilityRole="header" style={styles.title}>이 지점에 내 장소 저장</Text>
              <Text style={styles.subtitle} numberOfLines={2}>
                {hint || `${point ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : ''} · 이름은 나만 봐요`}
              </Text>
            </View>
            <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
              <Ionicons name="close" size={19} color={colors.inkSoft} />
            </PressableScale>
          </View>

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

          {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

          <Button
            label="이 지점에 저장"
            icon="bookmark-outline"
            fullWidth
            loading={saving}
            disabled={saving || !name.trim()}
            onPress={() => void save()}
          />
          <Text style={styles.hint}>검색에 없는 곳도 이름만 있으면 담을 수 있어요. 나중에 상세에서 위치를 고칠 수 있어요.</Text>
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
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  mark: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: {
    minHeight: 48, borderRadius: radius.md, backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.md, ...typography.body, color: colors.ink,
  },
  memo: { minHeight: 44 },
  error: { ...typography.small, color: colors.danger },
  hint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', lineHeight: 16 },
});
