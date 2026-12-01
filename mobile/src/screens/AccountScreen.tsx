import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage } from '../api/client';
import type { ApiClient } from '../api/client';
import type { AuthUser, MeResponse, PlaceStats, ReferralSummary } from '../api/types';
import { LegalLinks } from '../components/LegalLinks';
import { PressableScale } from '../components/PressableScale';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { providerLabel } from '../services/authProviders';
import { loadClipboardWriter } from '../services/clipboardNative';
import { writeClipboard } from '../utils/clipboard';
import { referralShareText } from '../utils/party';
import { confirmAction } from '../utils/confirmAction';
import { colors, radius, shadow, spacing, typography } from '../theme';

export interface AccountScreenProps {
  visible: boolean;
  api: ApiClient;
  /** 저장된 세션의 사용자(서버 응답 전에도 바로 보여 준다). */
  user: AuthUser | null;
  /** 광고 제거 적용 상태(서버 `me.user.ad_free`). */
  adFree: boolean;
  /** 광고 제거 가격 문구(`4,900원`). */
  priceLabel: string;
  onClose: () => void;
  onOpenAdFree: () => void;
  /** iOS Modal 이 완전히 닫힌 뒤(계정 → 광고 제거 시트로 한 박자 늦게 넘길 때). */
  onDismiss?: () => void;
  onSignOut: () => Promise<void>;
  /** 확인 후 삭제. 성공하면 `null`, 실패하면 화면에 보여 줄 메시지. */
  onDeleteAccount: () => Promise<string | null>;
  /** 서버에서 읽은 최신 계정 정보(광고 제거 등 앱 상태를 맞출 때). */
  onUserLoaded?: (me: MeResponse) => void;
}

/**
 * 계정 관리 시트 (issue #4).
 *
 * 로그인 방식·이메일/이름·광고 제거 상태를 보여 주고, 로그아웃과
 * **앱 안에서의 계정 삭제**(App Store 5.1.1(v))를 제공한다.
 * 삭제는 되돌릴 수 없어 확인 다이얼로그를 한 번 거친 뒤에만 `DELETE /api/auth/me` 를 부른다.
 */
export function AccountScreen({
  visible,
  api,
  user,
  adFree,
  priceLabel,
  onClose,
  onOpenAdFree,
  onDismiss,
  onSignOut,
  onDeleteAccount,
  onUserLoaded,
}: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 내 추천코드(레퍼럴): 계정 화면에서 바로 복사·공유하고, 친구 코드를 넣을 수 있다(백업 입력).
  const [referral, setReferral] = useState<ReferralSummary | null>(null);
  const [friendCode, setFriendCode] = useState('');
  const [referralBusy, setReferralBusy] = useState(false);
  const [referralNotice, setReferralNotice] = useState<string | null>(null);
  const { backdropStyle, sheetStyle } = useSheetAnimation(visible);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setError(null);
    void api
      .getMe()
      .then((response) => {
        if (cancelled) return;
        setMe(response);
        onUserLoaded?.(response);
      })
      .catch(() => undefined); // 401 은 클라이언트 훅이 로그인 화면으로 돌린다.
    void api
      .referralMe()
      .then((response) => {
        if (!cancelled) setReferral(response);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [visible, api, onUserLoaded]);

  const currentUser = me?.user ?? user;
  const stats: PlaceStats | null = me?.stats ?? null;
  const isAdFree = Boolean(currentUser?.ad_free ?? adFree);

  const signOut = useCallback(async () => {
    if (signingOut || deleting) return;
    setSigningOut(true);
    setError(null);
    try {
      await onSignOut();
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setSigningOut(false);
    }
  }, [deleting, onSignOut, signingOut]);

  const performDelete = useCallback(async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const message = await onDeleteAccount();
      if (message) setError(message);
    } finally {
      setDeleting(false);
    }
  }, [deleting, onDeleteAccount]);

  const confirmDelete = useCallback(() => {
    if (deleting || signingOut) return;
    const detail =
      stats && stats.total > 0
        ? `저장한 장소 ${stats.total}곳과 계정 정보가 함께 삭제되고, 되돌릴 수 없어요.`
        : '계정 정보가 삭제되고 되돌릴 수 없어요.';
    if (Platform.OS === 'web') {
      // 웹 미리보기에는 네이티브 Alert 이 없어 브라우저 확인창으로 같은 확인을 받는다.
      const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm;
      const ok = typeof confirmFn === 'function' ? confirmFn(`계정 및 모든 데이터 삭제\n\n${detail}`) : false;
      if (ok) void performDelete();
      return;
    }
    Alert.alert('계정 및 모든 데이터 삭제', detail, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => void performDelete() },
    ]);
  }, [deleting, performDelete, signingOut, stats]);

  /** 로그아웃: 게스트 계정이면 열쇠가 사라져 다시는 저장한 장소에 못 들어간다는 것을 먼저 알린다. */
  const confirmSignOut = useCallback(() => {
    if (signingOut || deleting) return;
    const isGuest = currentUser?.provider === 'guest';
    confirmAction({
      title: '로그아웃할까요?',
      message: isGuest
        ? '체험(게스트) 계정이에요. 로그아웃하면 열쇠가 사라져 저장한 장소에 다시 접근할 수 없어요.'
        : '다시 로그인하면 저장한 장소를 그대로 볼 수 있어요.',
      confirmLabel: '로그아웃',
      destructive: isGuest,
      onConfirm: () => void signOut(),
    });
  }, [currentUser?.provider, deleting, signOut, signingOut]);

  const copyReferral = useCallback(async () => {
    if (!referral) return;
    const ok = await writeClipboard(loadClipboardWriter, referral.code);
    setReferralNotice(ok ? '추천코드를 복사했어요.' : '복사하지 못했어요. 코드를 길게 눌러 주세요.');
  }, [referral]);

  const shareReferral = useCallback(async () => {
    if (!referral) return;
    try {
      await Share.share({ message: referralShareText(referral.code), title: '땅콩 추천코드' });
    } catch (e) {
      setReferralNotice(toUserMessage(e));
    }
  }, [referral]);

  const applyFriendCode = useCallback(async () => {
    if (referralBusy || !friendCode.trim()) return;
    setReferralBusy(true);
    setReferralNotice(null);
    try {
      const result = await api.applyReferral(friendCode.trim());
      setReferral(result);
      setFriendCode('');
      setReferralNotice(result.message);
    } catch (e) {
      setReferralNotice(toUserMessage(e));
    } finally {
      setReferralBusy(false);
    }
  }, [api, friendCode, referralBusy]);

  const initial = (currentUser?.display_name ?? currentUser?.email ?? '나').trim().slice(0, 1) || '나';
  const busy = signingOut || deleting;

  return (
    <Modal visible={visible} animationType="none" transparent onRequestClose={onClose} onDismiss={onDismiss}>
      <View style={styles.backdrop}>
        <Animated.View style={[styles.backdropFill, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
        </Animated.View>
        <Animated.View style={[styles.sheet, shadow.floating, sheetStyle, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.headerTitle}>계정</Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="계정 화면 닫기"
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={20} color={colors.inkSoft} />
            </PressableScale>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <View style={styles.profile}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
              <View style={styles.profileText}>
                <Text style={styles.profileName} numberOfLines={1}>
                  {currentUser?.display_name || '이름 없음'}
                </Text>
                <Text style={styles.profileMeta} numberOfLines={1}>
                  {providerLabel(currentUser?.provider)}
                  {currentUser?.email ? ` · ${currentUser.email}` : ''}
                </Text>
              </View>
            </View>

            {stats ? (
              <View style={styles.statsRow}>
                <Stat label="저장" value={stats.total} />
                <Stat label="가고 싶은 곳" value={stats.before} />
                <Stat label="다녀온 곳" value={stats.visited} />
              </View>
            ) : (
              <View style={styles.statsLoading}>
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            )}

            {referral ? (
              <View style={styles.referral}>
                <View style={styles.referralHead}>
                  <Text style={styles.referralTitle}>내 추천코드</Text>
                  <Text style={[styles.rewardPill, referral.reward.status === 'active' ? styles.rewardPillOn : null]}>
                    {referral.reward.status === 'active' ? '7일 패스 사용 중' : '친구 1명 = 7일 패스'}
                  </Text>
                </View>
                <Text selectable style={styles.referralCode}>
                  {referral.code}
                </Text>
                <Text style={styles.referralHint}>
                  내 코드 넣고 땅콩 시작하면 둘 다 혜택! 지금까지 {referral.invited_count}명이 함께해요.
                </Text>
                <View style={styles.referralActions}>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel="내 추천코드 복사"
                    onPress={() => void copyReferral()}
                    style={styles.referralGhost}
                  >
                    <Ionicons name="copy-outline" size={14} color={colors.ink} />
                    <Text style={styles.referralGhostText}>코드 복사</Text>
                  </PressableScale>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel="추천코드 공유"
                    onPress={() => void shareReferral()}
                    style={styles.referralPrimary}
                  >
                    <Ionicons name="share-social-outline" size={14} color={colors.onPrimary} />
                    <Text style={styles.referralPrimaryText}>친구에게 보내기</Text>
                  </PressableScale>
                </View>
                {!referral.applied_code ? (
                  <View style={styles.friendRow}>
                    <TextInput
                      value={friendCode}
                      onChangeText={setFriendCode}
                      placeholder="친구 코드 (PN-AB3K)"
                      placeholderTextColor={colors.inkFaint}
                      autoCapitalize="characters"
                      maxLength={20}
                      style={styles.friendInput}
                      accessibilityLabel="친구 추천코드"
                    />
                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel="친구 추천코드 적용"
                      accessibilityState={{ busy: referralBusy, disabled: referralBusy || !friendCode.trim() }}
                      disabled={referralBusy || !friendCode.trim()}
                      onPress={() => void applyFriendCode()}
                      style={[styles.friendApply, referralBusy || !friendCode.trim() ? styles.inactive : null]}
                    >
                      {referralBusy ? (
                        <ActivityIndicator size="small" color={colors.onPrimary} />
                      ) : (
                        <Text style={styles.friendApplyText}>적용</Text>
                      )}
                    </PressableScale>
                  </View>
                ) : (
                  <Text style={styles.appliedText}>적용한 코드: {referral.applied_code}</Text>
                )}
                {referralNotice ? <Text style={styles.referralNotice}>{referralNotice}</Text> : null}
              </View>
            ) : null}

            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={isAdFree ? '광고 제거 적용됨' : `광고 제거 구매 ${priceLabel}`}
              onPress={onOpenAdFree}
              style={styles.row}
            >
              <Ionicons name={isAdFree ? 'sparkles' : 'sparkles-outline'} size={18} color={colors.accent} />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>광고 제거</Text>
                <Text style={styles.rowSub}>{isAdFree ? '적용됨 · 평생' : `${priceLabel} · 한 번 결제`}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
            </PressableScale>

            <View style={styles.legal}>
              <Text style={styles.legalTitle}>약관·정책</Text>
              <LegalLinks pages={['privacy', 'terms', 'support']} />
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="로그아웃"
              accessibilityState={{ busy: signingOut, disabled: busy }}
              disabled={busy}
              onPress={confirmSignOut}
              style={[styles.signOutButton, busy ? styles.inactive : null]}
            >
              {signingOut ? (
                <ActivityIndicator size="small" color={colors.inkSoft} />
              ) : (
                <Text style={styles.signOutText}>로그아웃</Text>
              )}
            </PressableScale>

            <View style={styles.dangerZone}>
              <Text style={styles.dangerTitle}>계정 및 모든 데이터 삭제</Text>
              <Text style={styles.dangerBody}>
                계정, 저장한 장소, 만든 공유 링크가 모두 삭제되고 되돌릴 수 없어요. 삭제 후에는 같은 계정으로
                로그인해도 내용이 복구되지 않아요.
              </Text>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="계정 및 모든 데이터 삭제"
                accessibilityState={{ busy: deleting, disabled: busy }}
                disabled={busy}
                onPress={confirmDelete}
                style={[styles.deleteButton, busy ? styles.inactive : null]}
              >
                {deleting ? (
                  <ActivityIndicator size="small" color={colors.danger} />
                ) : (
                  <>
                    <Ionicons name="trash-outline" size={16} color={colors.danger} />
                    <Text style={styles.deleteText}>계정 및 모든 데이터 삭제</Text>
                  </>
                )}
              </PressableScale>
              <Text style={styles.deleteHint}>앱을 지우는 것만으로는 서버의 계정이 남아 있어요.</Text>
            </View>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  backdropFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.md,
  },
  headerTitle: { ...typography.title, color: colors.ink },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  content: { paddingHorizontal: spacing.screen, gap: spacing.md, paddingBottom: spacing.lg },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.title, color: colors.accentDark },
  profileText: { flex: 1, gap: 2 },
  profileName: { ...typography.subtitle, color: colors.ink },
  profileMeta: { ...typography.small, color: colors.inkSoft },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingVertical: spacing.md,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { ...typography.title, color: colors.ink },
  statLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  statsLoading: { alignItems: 'center', paddingVertical: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  rowText: { flex: 1, gap: 2 },
  referral: {
    backgroundColor: colors.peanutSoft,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: 4,
  },
  referralHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  referralTitle: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  rewardPill: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  rewardPillOn: { color: colors.mintDeep, backgroundColor: colors.mintSoft },
  referralCode: { ...typography.title, color: colors.peanutDeep, letterSpacing: 1, marginTop: 2 },
  referralHint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 17 },
  referralActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  referralGhost: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  referralGhostText: { ...typography.small, color: colors.ink, fontWeight: '700' },
  referralPrimary: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  referralPrimaryText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  friendRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  friendInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  friendApply: {
    minHeight: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendApplyText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  appliedText: { ...typography.micro, color: colors.mintDeep, marginTop: 6 },
  referralNotice: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', marginTop: 4 },
  rowTitle: { ...typography.subtitle, color: colors.ink },
  rowSub: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  legal: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg },
  legalTitle: { ...typography.small, color: colors.inkSoft, fontWeight: '600', marginBottom: spacing.xs },
  errorBox: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  errorText: { ...typography.small, color: colors.danger, lineHeight: 18 },
  signOutButton: {
    minHeight: 46,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { ...typography.subtitle, color: colors.inkSoft },
  dangerZone: {
    marginTop: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    gap: spacing.sm,
  },
  dangerTitle: { ...typography.subtitle, color: colors.danger },
  dangerBody: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  deleteButton: {
    minHeight: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deleteText: { ...typography.subtitle, color: colors.danger },
  deleteHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  pressed: { opacity: 0.82 },
  inactive: { opacity: 0.5 },
});
