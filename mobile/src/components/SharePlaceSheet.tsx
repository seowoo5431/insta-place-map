import {  useCallback, useEffect, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import { shareUrlWithRef } from '../utils/shareRef';
import type { Place, PlaceShare } from '../api/types';
import { PressableScale } from '../components/PressableScale';
import { loadClipboardWriter } from '../services/clipboardNative';
import { shareToStory, storyResultMessage } from '../services/shareCard';
import { remoteShareMessage, shareRemoteImage } from '../services/shareFile';
import { writeClipboard } from '../utils/clipboard';
import { confirmAction } from '../utils/confirmAction';
import { hapticLight } from '../services/haptics';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { AppText as Text } from './AppText';

/** 장소 1곳 공유 시트(#20·#21·#26).
 *
 * - **'공유 링크 만들기'를 눌렀을 때만** 서버에 링크를 만든다(시트를 열었다 닫아도 공개
 *   링크가 남지 않는다, 2차 점검 F2).
 * - 서버가 만든 링크·카드 그림을 그대로 보여 준다(카톡 미리보기가 이 카드로 뜬다).
 * - '링크 폐기'로 만든 링크를 바로 없앨 수 있다(`deleteSharedPlace`).
 * - '스토리로 공유'는 인스타 스토리 스킴 → 없으면 시스템 공유 시트 순서로 물러선다.
 * - 메모·별점, '다녀옴' 배지는 기본 비공개다. 켜면 새 링크가 만들어진다.
 */
export function SharePlaceSheet({
  api,
  place,
  visible,
  onClose,
  onToast,
}: {
  api: ApiClient;
  place: Place;
  visible: boolean;
  onClose: () => void;
  onToast?: (message: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [share, setShare] = useState<PlaceShare | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeVisits, setIncludeVisits] = useState(false);
  const [busy, setBusy] = useState(false);

  /** 링크 만들기/범위 바꾸기는 **사용자가 누를 때만** 서버를 부른다. */
  const create = useCallback(
    async (options?: { include_notes?: boolean; include_visits?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const result = await api.sharePlace(place.id, {
          include_notes: options?.include_notes ?? includeNotes,
          include_visits: options?.include_visits ?? includeVisits,
        });
        setShare(result);
        hapticLight('success');
      } catch (err) {
        setError(toUserMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [api, includeNotes, includeVisits, place.id],
  );

  useEffect(() => {
    if (!visible) return;
    // 시트를 열기만 해서는 링크를 만들지 않는다. 이전에 만든 링크도 새로 만들지 않고 비워 둔다.
    setShare(null);
    setError(null);
    setIncludeNotes(false);
    setIncludeVisits(false);
  }, [visible, place.id]);

  const revoke = useCallback(() => {
    if (!share) return;
    // 앱 안 확인 카드로 묻는다 — 시스템 알림창은 폰 다크 모드에서 검게 떠 앱 톤을 깨뜨렸다(A-3).
    confirmAction({
      title: '공유 링크를 폐기할까요?',
      message: '이 주소로는 더 이상 이 장소를 볼 수 없어요.',
      confirmLabel: '폐기',
      onConfirm: () => {
        void (async () => {
          setBusy(true);
          try {
            await api.deleteSharedPlace(share.slug);
            setShare(null);
            hapticLight('success');
            onToast?.('공유 링크를 폐기했어요.', 'success');
          } catch (err) {
            onToast?.(toUserMessage(err), 'error');
          } finally {
            setBusy(false);
          }
        })();
      },
    });
  }, [api, onToast, share]);

  const copy = useCallback(async () => {
    if (!share) return;
    const ok = await writeClipboard(loadClipboardWriter, shareUrlWithRef(share));
    hapticLight(ok ? 'success' : 'tap');
    onToast?.(ok ? '링크를 복사했어요' : '복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.', ok ? 'success' : 'error');
  }, [onToast, share]);

  const shareLink = useCallback(async () => {
    if (!share) return;
    setBusy(true);
    try {
      // `url` 은 넘기지 않는다 — message 안의 주소로 카톡이 미리보기 카드를 한 장만 만든다.
      await Share.share({ message: `${share.name}\n땅콩에서 저장한 곳이에요.\n${shareUrlWithRef(share)}`, title: share.name });
    } catch (err) {
      onToast?.(toUserMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }, [onToast, share]);

  const story = useCallback(async () => {
    if (!share) return;
    setBusy(true);
    try {
      // 1) 서버가 그린 9:16 카드를 기기로 받아 **이미지 자체**를 공유한다(#21).
      //    expo-sharing 이 없는 환경(웹·구버전)이면 아래 '링크+스토리 스킴'으로 물러선다.
      if (share.story_url) {
        const card = await shareRemoteImage(share.story_url, {
          fileName: `ttangkong-story-${share.slug}.png`,
          mimeType: 'image/png',
          uti: 'public.png',
          dialogTitle: '스토리 카드 공유',
        });
        if (card === 'shared') {
          hapticLight('success');
          onToast?.('스토리 카드를 공유했어요. 인스타그램을 고르면 스토리에 붙여요.', 'success');
          return;
        }
        if (card === 'failed') {
          onToast?.(remoteShareMessage(card), 'error');
        }
      }
      const result = await shareToStory(
        {
          canOpenUrl: (url) => Linking.canOpenURL(url),
          openUrl: (url) => Linking.openURL(url),
          share: async (payload) => {
            await Share.share(payload);
          },
        },
        {
          title: share.name,
          subtitle: [share.region, share.category].filter(Boolean).join(' · '),
          shareUrl: shareUrlWithRef(share),
          storyUrl: share.story_url,
        },
      );
      const message = storyResultMessage(result);
      if (message) onToast?.(message, result === 'failed' ? 'error' : 'info');
    } finally {
      setBusy(false);
    }
  }, [onToast, share]);

  const toggle = useCallback(
    (key: 'notes' | 'visits', value: boolean) => {
      const nextNotes = key === 'notes' ? value : includeNotes;
      const nextVisits = key === 'visits' ? value : includeVisits;
      if (key === 'notes') setIncludeNotes(value);
      else setIncludeVisits(value);
      // 이미 만든 링크가 있을 때만 범위를 바꾼다(없으면 '만들기'에서 반영된다).
      if (share) void create({ include_notes: nextNotes, include_visits: nextVisits });
    },
    [create, includeNotes, includeVisits, share],
  );

  if (!visible) return null;

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <Pressable accessibilityRole="button" accessibilityLabel="공유 닫기" style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text kind="display" accessibilityRole="header" style={styles.title}>이곳 공유하기</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} hitSlop={6} style={styles.close}>
            <Ionicons name="close" size={20} color={colors.inkSoft} />
          </PressableScale>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
          {!share && !loading ? (
            <View style={styles.startCard}>
              <Text kind="display" style={styles.startTitle}>공유 링크를 만들까요?</Text>
              <Text style={styles.startBody}>
                링크를 만든 뒤에 카톡·인스타로 보낼 수 있어요. 보내지 않으면 아무것도 공개되지 않아요.
              </Text>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="공유 링크 만들기"
                accessibilityState={{ busy: loading }}
                disabled={busy}
                onPress={() => void create()}
                style={styles.primary}
              >
                {loading ? (
                  <ActivityIndicator color={colors.onPrimary} />
                ) : (
                  <>
                    <Ionicons name="link-outline" size={16} color={colors.onPrimary} />
                    <Text kind="tight" style={styles.primaryText}>공유 링크 만들기</Text>
                  </>
                )}
              </PressableScale>
            </View>
          ) : null}
          {loading && !share ? (
            <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
          ) : null}
          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
              <PressableScale accessibilityRole="button" onPress={() => void create()} style={styles.retry}>
                <Text kind="tight" style={styles.retryText}>다시 시도</Text>
              </PressableScale>
            </View>
          ) : null}

          {share ? (
            <>
              {/* 카톡·인스타에 붙을 미리보기 카드. 서버가 그린 그림을 그대로 보여 준다. */}
              <View style={styles.preview}>
                <Image source={{ uri: share.card_url }} style={styles.previewImage} resizeMode="cover" accessibilityLabel={`${share.name} 공유 카드`} />
                <View style={styles.previewMeta}>
                  <Text style={styles.previewName} numberOfLines={1}>{share.name}</Text>
                  <Text kind="tight" style={styles.previewSub} numberOfLines={1}>
                    {[share.region, share.category, share.visited ? '다녀옴' : null].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              </View>

              <Text kind="tight" selectable style={styles.url}>{shareUrlWithRef(share)}</Text>

              <View style={styles.primaryRow}>
                <PressableScale accessibilityRole="button" accessibilityLabel="링크 공유하기" disabled={busy}
                  onPress={() => void shareLink()} containerStyle={styles.slot} style={styles.primary}>
                  <Ionicons name="share-outline" size={16} color={colors.onPrimary} />
                  <Text kind="tight" style={styles.primaryText}>공유하기</Text>
                </PressableScale>
                <PressableScale accessibilityRole="button" accessibilityLabel="링크 복사" onPress={() => void copy()}
                  containerStyle={styles.slot} style={styles.ghost}>
                  <Ionicons name="link-outline" size={16} color={colors.ink} />
                  <Text kind="tight" style={styles.ghostText}>링크 복사</Text>
                </PressableScale>
              </View>

              <PressableScale accessibilityRole="button" accessibilityLabel="인스타 스토리로 공유" disabled={busy}
                onPress={() => void story()} style={styles.story}>
                <Ionicons name="logo-instagram" size={20} color={colors.danger} />
                <Text kind="tight" style={styles.storyText}>인스타 스토리로 공유</Text>
              </PressableScale>

              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="공유 링크 폐기"
                accessibilityState={{ busy }}
                disabled={busy}
                onPress={revoke}
                style={styles.revoke}
              >
                <Ionicons name="trash-outline" size={16} color={colors.danger} />
                <Text kind="tight" style={styles.revokeText}>링크 폐기</Text>
              </PressableScale>

              <View style={styles.switchRow}>
                <View style={styles.switchText}>
                  <Text kind="tight" style={styles.switchTitle}>내 메모·별점도 함께 공개</Text>
                  <Text kind="tight" style={styles.switchHint}>끄면 이름·메뉴·위치만 공개</Text>
                </View>
                <Switch value={includeNotes} onValueChange={(value) => toggle('notes', value)}
                  trackColor={{ false: colors.line, true: colors.accent }} thumbColor={colors.white} />
              </View>
              <View style={styles.switchRow}>
                <View style={styles.switchText}>
                  <Text kind="tight" style={styles.switchTitle}>'다녀옴 · 또 갈래요' 배지 보여 주기</Text>
                  <Text kind="tight" style={styles.switchHint}>기본 비공개 · 켜면 공개</Text>
                </View>
                <Switch value={includeVisits} onValueChange={(value) => toggle('visits', value)}
                  trackColor={{ false: colors.line, true: colors.accent }} thumbColor={colors.white} />
              </View>
              {loading ? <Text kind="tight" style={styles.hint}>링크를 새로 만드는 중…</Text> : null}
            </>
          ) : null}
        </ScrollView>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 30, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.sm,
    maxHeight: '88%',
    ...shadow.md,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.line, marginBottom: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  title: { ...typography.heading, color: colors.ink },
  close: { width: 36, height: 36, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  body: { gap: spacing.md, paddingBottom: spacing.md },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  errorCard: { backgroundColor: colors.dangerSoft, borderRadius: radius.control, borderCurve: 'continuous', padding: spacing.md, gap: spacing.sm },
  errorText: { ...typography.small, color: colors.danger },
  retry: { alignSelf: 'flex-start' },
  retryText: { ...typography.small, color: colors.danger, fontFamily: fontFamily.bold },
  preview: { borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.card },
  previewImage: { width: '100%', height: 168, backgroundColor: colors.surface },
  previewMeta: { padding: spacing.md, gap: 2 },
  previewName: { ...typography.heading, color: colors.ink },
  previewSub: { ...typography.small, color: colors.inkSoft },
  url: {
    ...typography.small, color: colors.inkSoft, backgroundColor: colors.surface,
    borderRadius: radius.control, borderCurve: 'continuous', padding: spacing.md,
  },
  primaryRow: { flexDirection: 'row', gap: spacing.sm },
  slot: { flex: 1 },
  primary: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.accent, borderRadius: radius.control, borderCurve: 'continuous', paddingVertical: 12,
  },
  primaryText: { ...typography.small, color: colors.onPrimary, fontFamily: fontFamily.bold },
  ghost: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.card, borderRadius: radius.control, borderCurve: 'continuous', paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  ghostText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  story: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.dangerSoft, borderRadius: radius.control, borderCurve: 'continuous', paddingVertical: 12,
  },
  storyText: { ...typography.small, color: colors.danger, fontFamily: fontFamily.bold },
  hint: { ...typography.caption, color: colors.inkFaint, textAlign: 'center' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
  startCard: { backgroundColor: colors.card, borderRadius: radius.card, borderCurve: 'continuous', padding: spacing.md, gap: spacing.sm },
  startTitle: { ...typography.heading, color: colors.ink },
  startBody: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  revoke: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 8, borderRadius: radius.control, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  revokeText: { ...typography.small, color: colors.danger, fontFamily: fontFamily.bold },
  switchText: { flex: 1, gap: 2 },
  switchTitle: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  switchHint: { ...typography.caption, color: colors.inkSoft },
});
