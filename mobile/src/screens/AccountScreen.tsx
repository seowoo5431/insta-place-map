import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { AppText as Text } from '../components/AppText';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage } from '../api/client';
import type { ApiClient } from '../api/client';
import type { AuthUser, MeResponse, PlaceStats } from '../api/types';
import { Button } from '../components/Button';
import { LegalLinks } from '../components/LegalLinks';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { providerLabel } from '../services/authProviders';
import { badgesFor, topBadge } from '../utils/badges';
import { confirmAction } from '../utils/confirmAction';
import { opacity, radius, shadow, spacing, touchSize, typography } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { THEME_MODE_OPTIONS } from '../services/themePreference';
import { adFreeRowState } from '../services/adFreeSale';
import { AppDialogLayer } from '../components/AppDialog';

export interface AccountScreenProps {
  visible: boolean;
  api: ApiClient;
  /** 저장된 세션의 사용자(서버 응답 전에도 바로 보여 준다). */
  user: AuthUser | null;
  /** 광고 제거 적용 상태(서버 `me.user.ad_free`). */
  adFree: boolean;
  /** 광고 제거 가격 문구(`4,900원`). */
  priceLabel: string;
  /**
   * '광고 제거' 유료 판매를 화면에 그려도 되는지(무료 출시 빌드에서는 false).
   * false 면 구매 줄·가격·구매 복원을 아예 그리지 않는다(App Store 는 작동하지 않는 구매 버튼을 리젝한다).
   */
  adFreeSaleVisible?: boolean;
  onClose: () => void;
  onOpenAdFree: () => void;
  /** 새 기기에서 이미 산 광고 제거를 복원한다(성공 `null`, 실패 메시지). */
  onRestorePurchases?: () => Promise<string | null>;
  onOpenGuide: () => void;
  onEnableAnalysisAlerts?: () => void;
  analysisAlertsEnabled?: boolean;
  /** iOS Modal 이 완전히 닫힌 뒤(계정 → 광고 제거 시트로 한 박자 늦게 넘길 때). */
  onDismiss?: () => void;
  onSignOut: () => Promise<void>;
  /** 게스트일 때: 로그인하고 지금까지 담은 장소를 그 계정으로 옮긴다. */
  onLinkAccount?: () => void;
  /** 확인 후 삭제. 성공하면 `null`, 실패하면 화면에 보여 줄 메시지. */
  onDeleteAccount: () => Promise<string | null>;
  /** 서버에서 읽은 최신 계정 정보(광고 제거 등 앱 상태를 맞출 때). */
  onUserLoaded?: (me: MeResponse) => void;
}

/**
 * 앱 사용법, 화면 모션, 계정 관리를 모아 둔 설정 화면.
 *
 * 카드를 흩어 놓는 대신 **한 덩어리의 그룹**으로 묶는다: 앱 사용(사용법·알림·모션·밝기) →
 * 내 정보(프로필·통계·도장) → 앱(광고 제거) → 약관 → 계정(로그아웃·삭제).
 * 모든 행은 같은 높이(54px 이상)·같은 좌우 여백·헤어라인 구분선을 쓴다.
 * 삭제는 되돌릴 수 없어 확인 다이얼로그를 한 번 거친 뒤에만 `DELETE /api/auth/me` 를 부른다.
 */
export function AccountScreen({
  visible,
  api,
  user,
  adFree,
  priceLabel,
  adFreeSaleVisible = false,
  onClose,
  onOpenAdFree,
  onRestorePurchases,
  onOpenGuide,
  onEnableAnalysisAlerts,
  analysisAlertsEnabled,
  onDismiss,
  onSignOut,
  onDeleteAccount,
  onUserLoaded,
  onLinkAccount,
}: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const theme = useTheme();
  const motion = useMotionSettings();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 계정 정보(통계)를 못 읽었을 때: 스피너를 영원히 돌리지 않고 한 줄로 알리고 다시 시도한다.
  const [meError, setMeError] = useState<string | null>(null);
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });

  const loadMe = useCallback(async () => {
    setError(null);
    setMeError(null);
    try {
      const response = await api.getMe();
      setMe(response);
      onUserLoaded?.(response);
    } catch (err) {
      // 401 은 클라이언트 훅이 로그인 화면으로 돌린다. 그 밖의 실패는 여기서 알린다.
      setMeError(toUserMessage(err));
    }
  }, [api, onUserLoaded]);

  useEffect(() => {
    if (!visible) return undefined;
    let cancelled = false;
    setError(null);
    setMeError(null);
    void api
      .getMe()
      .then((response) => {
        if (cancelled) return;
        setMe(response);
        onUserLoaded?.(response);
      })
      .catch((err: unknown) => {
        if (!cancelled) setMeError(toUserMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [visible, api, onUserLoaded]);

  const currentUser = me?.user ?? user;
  const stats: PlaceStats | null = me?.stats ?? null;
  const stampProgress = stats?.total ? Math.min(100, Math.round(100 * stats.visited / stats.total)) : 0;
  const isAdFree = Boolean(currentUser?.ad_free ?? adFree);
  // '광고 제거' 줄의 상태 — 판매 중이 아니면 산 계정에게만 '적용됨'을 조용히 보여 준다.
  const adFreeRow = adFreeRowState(adFreeSaleVisible, isAdFree);
  // AI 분석 무료 한도(me.ai_quota). 광고 제거 계정은 '무제한'.
  const quota = me?.ai_quota ?? null;
  const [restoring, setRestoring] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const restore = useCallback(async () => {
    if (!onRestorePurchases || restoring) return;
    setRestoring(true);
    setRestoreNotice(null);
    try {
      const error = await onRestorePurchases();
      setRestoreNotice(error ?? '구매를 복원했어요. 이제 광고 없이 써요.');
    } finally {
      setRestoring(false);
    }
  }, [onRestorePurchases, restoring]);
  const quotaText = !quota
    ? undefined
    : quota.unlimited
      ? '무제한'
      : `오늘 ${quota.used}/${quota.limit ?? quota.daily_free_limit}회`;

  const signOut = useCallback(async () => {
    if (signingOut || deleting) return;
    setSigningOut(true);
    setError(null);
    try {
      hapticLight('select');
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
        ? `저장한 장소 ${stats.total}곳, 사진, 폴더, 만든 공유 링크, 분석 기록까지 계정과 함께 지워지고 되돌릴 수 없어요.`
        : '계정 정보, 사진, 폴더, 공유 링크, 분석 기록이 함께 지워지고 되돌릴 수 없어요.';
    if (Platform.OS === 'web') {
      // 웹 미리보기에는 네이티브 Alert 이 없어 브라우저 확인창으로 같은 확인을 받는다.
      const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm;
      const ok = typeof confirmFn === 'function' ? confirmFn(`계정 및 모든 데이터 삭제\n\n${detail}`) : false;
      if (ok) void performDelete();
      return;
    }
    confirmAction({
      title: '계정 및 모든 데이터 삭제',
      message: detail,
      confirmLabel: '삭제',
      onConfirm: () => void performDelete(),
    });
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

  const initial = (currentUser?.display_name ?? currentUser?.email ?? '나').trim().slice(0, 1) || '나';
  const busy = signingOut || deleting;

  return (
    <Modal visible={rendered} animationType="none" transparent onRequestClose={onClose} onDismiss={onDismiss}>
      <View style={styles.backdrop}>
        <Animated.View style={[styles.backdropFill, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
        </Animated.View>
        <Animated.View style={[styles.sheet, shadow.floating, sheetStyle, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={styles.handle} {...panHandlers} />
          <View style={styles.header}>
            <Text style={styles.headerTitle}>설정</Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="설정 닫기"
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={20} color={colors.inkSoft} />
            </PressableScale>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>앱 사용</Text>
              <View style={styles.group}>
                <SettingsRow icon="help-circle-outline" title="사용법" chevron onPress={onOpenGuide} />
                {onEnableAnalysisAlerts ? <>
                  <View style={styles.separator} />
                  <SettingsRow icon="notifications-outline" title="공유 결과 알림" value={analysisAlertsEnabled ? '켜짐' : '켜기'}
                    disabled={analysisAlertsEnabled} onPress={onEnableAnalysisAlerts} />
                </> : null}
                <View style={styles.separator} />
                <View style={styles.row}>
                  <Ionicons name="sparkles-outline" size={19} color={colors.inkSoft} />
                  <Text style={styles.rowTitle}>화면 모션</Text>
                  <Switch
                    accessibilityLabel={motion.systemReduceMotion ? '화면 모션, 기기의 동작 줄이기가 켜져 있어요' : '화면 모션'}
                    value={motion.animated}
                    disabled={!motion.ready || motion.systemReduceMotion}
                    onValueChange={motion.toggle}
                  />
                </View>
                {/* 밝기(#43): 자동(기기 설정)·밝게·어둡게. 지도·시트 팔레트가 바로 바뀐다. */}
                <View style={styles.separator} />
                <View style={styles.row}>
                  <Ionicons name={theme.scheme === 'dark' ? 'moon' : 'sunny-outline'} size={19} color={colors.inkSoft} />
                  <Text style={styles.rowTitle}>화면 밝기</Text>
                </View>
                <View style={styles.themeRow} accessibilityRole="radiogroup" accessibilityLabel="화면 밝기 고르기">
                  {THEME_MODE_OPTIONS.map((option) => {
                    const on = theme.mode === option.value;
                    return (
                      <PressableScale
                        key={option.value}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={`${option.label}, ${option.description}`}
                        onPress={() => { hapticLight('select'); theme.setMode(option.value); }}
                        containerStyle={styles.themeChoiceSlot}
                        style={[styles.themeChoice, on ? styles.themeChoiceOn : null]}
                      >
                        <Text style={[styles.themeChoiceText, on ? styles.themeChoiceTextOn : null]}>{option.label}</Text>
                      </PressableScale>
                    );
                  })}
                </View>
              </View>
            </View>
            <Text style={styles.groupTitle}>내 계정</Text>

            {/* ── 내 정보 ─────────────────────────────────────────── */}
            <View style={styles.group}>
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
              <View style={styles.separator} />
              {stats ? (
                <View style={styles.statsRow}>
                  <Stat label="저장" value={stats.total} />
                  <View style={styles.statDivider} />
                  <Stat label="가고 싶은 곳" value={stats.before} />
                  <View style={styles.statDivider} />
                  <Stat label="다녀온 곳" value={stats.visited} />
                </View>
              ) : meError ? (
                <View style={styles.statsFailed}>
                  <Text style={styles.statsFailedText} accessibilityLiveRegion="polite">
                    통계를 불러오지 못했어요. {meError}
                  </Text>
                  <Button label="다시 불러오기" variant="secondary" size="sm" icon="refresh"
                    onPress={() => void loadMe()} />
                </View>
              ) : (
                <View style={styles.statsLoading}>
                  <ActivityIndicator size="small" color={colors.accent} />
                </View>
              )}
              {stats && topBadge(badgesFor({ saved: stats.total, visited: stats.visited, love: stats.love ?? 0 })) ? (
                <View style={styles.badgeStrip}>
                  {badgesFor({ saved: stats.total, visited: stats.visited, love: stats.love ?? 0 })
                    .filter((badge) => badge.earned)
                    .slice(-3)
                    .map((badge) => (
                      <View key={badge.id} style={styles.badgePill}>
                        <Text style={styles.badgePillText}>{badge.emoji} {badge.label}</Text>
                      </View>
                    ))}
                </View>
              ) : null}
            </View>

            {currentUser?.provider === 'guest' && onLinkAccount ? (
              <View style={styles.groupWrap}>
                <Text style={styles.groupTitle}>계정 이어가기</Text>
                <View style={styles.group}>
                  <SettingsRow
                    icon="log-in-outline"
                    title="로그인하고 내 장소 이어가기"
                    value="그대로 옮겨요"
                    chevron
                    onPress={onLinkAccount}
                    disabled={busy}
                  />
                </View>
                <Text style={styles.groupFootnote}>
                  지금 담은 장소·폴더·사진·메모·다녀온 기록이 로그인 계정으로 그대로 옮겨져요. 옮긴 뒤에는 다른
                  기기에서도 같은 지도를 볼 수 있어요.
                </Text>
              </View>
            ) : null}

            {stats ? (
              <View style={styles.groupWrap}>
                <Text style={styles.groupTitle}>도장 깨기</Text>
                <View style={[styles.group, styles.stamp]}>
                  <Text style={styles.stampText}>다녀온 곳 {stats.visited} / 전체 {stats.total}</Text>
                  <View
                    accessibilityRole="progressbar"
                    accessibilityValue={{ min: 0, max: 100, now: stampProgress }}
                    style={styles.stampTrack}
                  >
                    <View style={[styles.stampFill, { width: `${stampProgress}%` }]} />
                  </View>
                  <Text style={styles.stampText}>
                    {stats.total === 0
                      ? '첫 도장을 찍어 보세요'
                      : `또 갈래요 ${stats.love ?? 0} · 괜찮아요 ${stats.ok ?? 0} · 아쉬워요 ${stats.skip ?? 0}`}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* ── 앱 ────────────────────────────────────────────── */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>앱</Text>
              <View style={styles.group}>
                {/* 판매 중이 아니면 '광고 제거' 구매 줄과 복원을 아예 그리지 않는다(무료 출시 빌드). */}
                <SettingsRow
                  icon="sparkles-outline"
                  title="AI 분석 무료"
                  value={quotaText ?? '하루 5회'}
                  chevron={adFreeSaleVisible}
                  onPress={adFreeSaleVisible ? onOpenAdFree : undefined}
                />
                {adFreeRow !== 'hidden' ? (
                  <>
                    <View style={styles.separator} />
                    <SettingsRow
                      icon={isAdFree ? 'sparkles' : 'sparkles-outline'}
                      title="광고 제거"
                      value={isAdFree ? '적용됨 · 평생' : `${priceLabel} · 한 번 결제`}
                      chevron={adFreeRow === 'buy'}
                      onPress={adFreeRow === 'buy' ? onOpenAdFree : undefined}
                    />
                  </>
                ) : null}
                {onRestorePurchases && adFreeRow === 'buy' ? (
                  <>
                    <View style={styles.separator} />
                    <SettingsRow
                      icon="refresh-outline"
                      title="구매 복원"
                      value={restoring ? '확인 중…' : '이미 산 적 있으면'}
                      onPress={() => void restore()}
                      disabled={restoring}
                    />
                  </>
                ) : null}
              </View>
              <Text style={styles.groupFootnote}>
                {adFreeSaleVisible
                  ? 'AI 분석은 하루 5회까지 무료예요. 광고를 보면 +5회, 광고 제거를 사면 무제한이에요. 지도 링크·직접 검색은 무제한이에요.'
                  : 'AI 분석은 하루 5회까지 무료예요. 광고를 보면 +5회 더 쓸 수 있어요. 지도 링크·직접 검색은 무제한이에요.'}
              </Text>
              {restoreNotice ? <Text style={styles.groupNotice}>{restoreNotice}</Text> : null}
            </View>

            {/* ── 약관·정책 ─────────────────────────────────────── */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>약관·정책</Text>
              <View style={[styles.group, styles.legalGroup]}>
                <LegalLinks pages={['privacy', 'terms', 'support']} />
              </View>
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {/* ── 계정 ──────────────────────────────────────────── */}
            <View style={styles.group}>
              <SettingsRow
                icon="log-out-outline"
                title="로그아웃"
                busy={signingOut}
                onPress={confirmSignOut}
                disabled={busy}
              />
            </View>

            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>계정 삭제</Text>
              <View style={styles.group}>
                <SettingsRow
                  icon="trash-outline"
                  title="계정 및 모든 데이터 삭제"
                  danger
                  busy={deleting}
                  onPress={confirmDelete}
                  disabled={busy}
                />
              </View>
              <Text style={styles.groupFootnote}>
                계정, 저장한 장소와 사진, 폴더, 만든 공유 링크, 공유 시트 분석 기록이 모두 삭제되고 되돌릴 수
                없어요. 다른 사람이 이미 자기 지도에 담아 간 사본은 그 사람의 것이 되어 남아요. 앱을 지우는 것만으로는
                서버의 계정이 남아 있어요.
              </Text>
            </View>
          </ScrollView>
        </Animated.View>
      </View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

/** 설정 한 줄 — 아이콘 · 제목 · (값) · (복사 아이콘/chevron/스피너). 높이는 항상 54px 이상. */
function SettingsRow({
  icon,
  title,
  value,
  onPress,
  chevron = false,
  actionIcon,
  danger = false,
  busy = false,
  disabled = false,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  value?: string;
  /** 없으면 누를 수 없는 정보 줄로 그린다(예: 판매를 잠시 닫은 뒤의 '적용됨' 상태). */
  onPress?: () => void;
  chevron?: boolean;
  actionIcon?: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const content = (
    <>
      {icon ? <Ionicons name={icon} size={18} color={danger ? colors.danger : colors.inkSoft} /> : null}
      <Text style={[styles.rowTitle, danger ? styles.rowTitleDanger : null]} numberOfLines={1}>
        {title}
      </Text>
      {value ? (
        <Text style={styles.rowValue} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {busy ? (
        <ActivityIndicator size="small" color={danger ? colors.danger : colors.inkSoft} />
      ) : actionIcon ? (
        <Ionicons name={actionIcon} size={17} color={colors.inkFaint} />
      ) : chevron ? (
        <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
      ) : null}
    </>
  );
  // 누를 일이 없는 줄(판매 중지 상태의 '적용됨')은 버튼이 아니라 글자 줄로만 그린다.
  if (!onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={value ? `${title} ${value}` : title}>
        {content}
      </View>
    );
  }
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={value ? `${title} ${value}` : title}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, disabled ? styles.inactive : null]}
    >
      {content}
    </PressableScale>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  backdropFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sheet: {
    maxHeight: '90%',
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
    width: touchSize,
    height: touchSize,
    borderRadius: touchSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  content: { paddingHorizontal: spacing.screen, gap: spacing.xl, paddingBottom: spacing.lg },

  // iOS 설정식 그룹: 옅은 회색 면 + 같은 높이의 흰 행 + 헤어라인 구분선.
  groupWrap: { gap: spacing.xs },
  groupTitle: {
    ...typography.micro,
    color: colors.inkSoft,
    fontWeight: '600',
    paddingLeft: spacing.xs,
  },
  group: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: spacing.lg },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.title, color: colors.accentDark },
  profileText: { flex: 1, gap: 2 },
  profileName: { ...typography.subtitle, color: colors.ink },
  profileMeta: { ...typography.small, color: colors.inkSoft },
  stamp: { padding: spacing.lg, gap: spacing.sm },
  stampText: { ...typography.small, color: colors.ink },
  stampTrack: { height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  stampFill: { height: '100%', backgroundColor: colors.accent },
  statsRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { ...typography.title, color: colors.ink },
  statLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: colors.line },
  statsLoading: { alignItems: 'center', paddingVertical: spacing.lg },
  statsFailed: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, alignItems: 'flex-start' },
  statsFailedText: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 16 },
  badgeStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  badgePill: { backgroundColor: colors.peanutSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  badgePillText: { ...typography.micro, color: colors.accent, fontWeight: '800' },
  themeRow: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  themeChoiceSlot: { flex: 1 },
  themeChoice: {
    flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.sm, backgroundColor: colors.surfaceMuted,
  },
  themeChoiceOn: { backgroundColor: colors.peanutSoft },
  themeChoiceText: { ...typography.small, color: colors.inkSoft },
  themeChoiceTextOn: { color: colors.accentDark, fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 54,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  rowTitle: { ...typography.subtitle, color: colors.ink, flex: 1 },
  rowTitleDanger: { color: colors.danger },
  rowValue: { ...typography.small, color: colors.inkSoft, maxWidth: '48%', textAlign: 'right' },
  legalGroup: { paddingVertical: spacing.md, paddingHorizontal: spacing.sm },
  groupFootnote: {
    ...typography.micro,
    color: colors.inkFaint,
    fontWeight: '400',
    lineHeight: 17,
    paddingHorizontal: spacing.xs,
  },
  groupNotice: { ...typography.micro, color: colors.mintDeep, paddingHorizontal: spacing.xs },
  inlineForm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  inlineInput: {
    flex: 1,
    minHeight: touchSize,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  inlineButton: {
    minHeight: touchSize,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineButtonText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  errorBox: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  errorText: { ...typography.small, color: colors.danger, lineHeight: 18 },
  inactive: { opacity: opacity.disabled },
});
