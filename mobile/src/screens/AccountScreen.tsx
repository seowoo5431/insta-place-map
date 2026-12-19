import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';
import { AppText as Text } from '../components/AppText';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toUserMessage } from '../api/client';
import type { ApiClient } from '../api/client';
import type { AuthUser, FeedbackCategory, MeResponse, PlaceStats } from '../api/types';
import { Button } from '../components/Button';
import { LegalLinks } from '../components/LegalLinks';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import type { AnalysisAlertPermission } from '../services/analysisNotificationsNative';
import { providerLabel } from '../services/authProviders';
import { badgesFor, topBadge } from '../utils/badges';
import { confirmAction } from '../utils/confirmAction';
import { opacity, radius, shadow, spacing, touchSize, typography } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { THEME_MODE_OPTIONS } from '../services/themePreference';
import { adFreeRowState } from '../services/adFreeSale';
import { AppDialogLayer } from '../components/AppDialog';
import { readAppInfo } from '../services/appInfo';
import { FEEDBACK_CATEGORY_OPTIONS, feedbackErrorMessage, isFeedbackSendable } from '../utils/feedbackSheet';
import { NICKNAME_MAX_LENGTH, validateNickname } from '../utils/nickname';

// #159 is not deployed. Do not let TestFlight call an unavailable account endpoint.
const PROFILE_NICKNAME_EDIT_AVAILABLE = false;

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
  analysisAlertPermission?: AnalysisAlertPermission;
  /** 12차 S2: 확장의 "찾고 있어요" 접수 배너(기본 켜짐, 설정에서 끈다). */
  acceptedBanner?: boolean;
  onToggleAcceptedBanner?: (value: boolean) => void;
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
 * 내 정보(설정) 화면.
 *
 * 2026-12-15 개편: **내 정보를 맨 위로** 올리고, 두꺼운 '도장 깨기' 카드와 섹션마다 길게 붙던
 * 설명 문구를 걷어냈다. 화면은 네 덩어리만 남는다 — ① 프로필 + 3칸 통계(+한 줄 도장 막대)
 * ② 앱·이용 설정(AI 분석 무료·사용법·알림·화면 밝기·모션) ③ 약관 ④ 계정(로그아웃·삭제).
 * 긴 안내가 필요하면 그 줄을 눌렀을 때 뜨는 시트·확인 카드가 맡는다(삭제 경고도 확인 카드 안에 있다).
 *
 * 모든 행은 같은 높이(54px 이상)·같은 좌우 여백·헤어라인 구분선을 쓴다. 삭제는 되돌릴 수 없어
 * 확인 다이얼로그를 한 번 거친 뒤에만 `DELETE /api/auth/me` 를 부른다.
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
  analysisAlertPermission = 'unavailable',
  acceptedBanner = true,
  onToggleAcceptedBanner,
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
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [nicknameSaving, setNicknameSaving] = useState(false);
  const [nicknameNotice, setNicknameNotice] = useState(false);
  const [justSavedNickname, setJustSavedNickname] = useState<{ owner: string; value: string } | null>(null);
  const nicknameRequest = useRef<AbortController | null>(null);
  const nicknameRevision = useRef(0);
  const userId = user?.id;
  useEffect(() => {
    setNicknameDraft(null);
    setNicknameError(null);
    setNicknameSaving(false);
    setNicknameNotice(false);
    return () => { nicknameRequest.current?.abort(); nicknameRequest.current = null; };
  }, [userId, visible]);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 계정 정보(통계)를 못 읽었을 때: 스피너를 영원히 돌리지 않고 한 줄로 알리고 다시 시도한다.
  const [meError, setMeError] = useState<string | null>(null);
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });

  const loadMe = useCallback(async () => {
    setError(null);
    setMeError(null);
    const revision = nicknameRevision.current;
    try {
      const response = await api.getMe();
      if (response.user.id !== userId) return;
      setMe(response);
      if (revision === nicknameRevision.current) setJustSavedNickname(null);
      onUserLoaded?.(response);
    } catch (err) {
      // 401 은 클라이언트 훅이 로그인 화면으로 돌린다. 그 밖의 실패는 여기서 알린다.
      setMeError(toUserMessage(err));
    }
  }, [api, onUserLoaded, userId]);

  useEffect(() => {
    if (!visible) return undefined;
    let cancelled = false;
    const revision = nicknameRevision.current;
    setError(null);
    setMeError(null);
    void api
      .getMe()
      .then((response) => {
        if (cancelled || response.user.id !== userId) return;
        setMe(response);
        if (revision === nicknameRevision.current) setJustSavedNickname(null);
        onUserLoaded?.(response);
      })
      .catch((err: unknown) => {
        if (!cancelled) setMeError(toUserMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [visible, api, onUserLoaded, userId]);

  const currentMe = me && me.user.id === userId ? me : null;
  const currentUser = currentMe?.user ?? user;
  const nickname = justSavedNickname && justSavedNickname.owner === userId
    ? justSavedNickname.value : currentUser?.nickname;
  const profileName = nickname || currentUser?.display_name
    || (currentUser?.provider === 'guest' ? '게스트' : '이름 없음');
  const validNickname = nicknameDraft === null ? null : validateNickname(nicknameDraft);
  const saveNickname = async () => {
    if (!PROFILE_NICKNAME_EDIT_AVAILABLE || !userId || !validNickname || nicknameRequest.current || validNickname === nickname) return;
    const controller = new AbortController();
    nicknameRequest.current = controller;
    setNicknameSaving(true);
    setNicknameError(null);
    try {
      const result = await api.updateNickname(validNickname, { signal: controller.signal });
      if (controller.signal.aborted) return;
      nicknameRevision.current += 1;
      setJustSavedNickname({ owner: userId, value: result.nickname });
      setMe((previous) => previous?.user.id === userId
        ? { ...previous, user: { ...previous.user, nickname: result.nickname } } : previous);
      setNicknameDraft(null);
      setNicknameNotice(true);
    } catch (err) {
      if (!controller.signal.aborted) setNicknameError(toUserMessage(err));
    } finally {
      if (nicknameRequest.current === controller) {
        nicknameRequest.current = null;
        setNicknameSaving(false);
      }
    }
  };
  const stats: PlaceStats | null = currentMe?.stats ?? null;
  const stampProgress = stats?.total ? Math.min(100, Math.round(100 * stats.visited / stats.total)) : 0;
  // 뱃지는 한 줄에 하나만 — 프로필 옆에 조용히 얹는다(목록으로 늘어놓지 않는다).
  const badge = stats
    ? topBadge(badgesFor({ saved: stats.total, visited: stats.visited, love: stats.love ?? 0 }))
    : null;
  const isAdFree = Boolean(currentUser?.ad_free ?? adFree);
  // '광고 제거' 줄의 상태 — 판매 중이 아니면 산 계정에게만 '적용됨'을 조용히 보여 준다.
  const adFreeRow = adFreeRowState(adFreeSaleVisible, isAdFree);
  // AI 분석 무료 한도(me.ai_quota). 광고 제거 계정은 '무제한'.
  const quota = currentMe?.ai_quota ?? null;
  const [restoring, setRestoring] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  // '의견 보내기'(2026-12-17): 버그 제보·기능 제안·기타 한 줄. 계정 모달 안 오버레이로 띄운다
  // (RN Modal 을 또 겹치지 않는다 — iOS 에서 두 번째 모달이 안 뜨는 사례가 있었다).
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationSettingsError, setNotificationSettingsError] = useState(false);
  useEffect(() => {
    if (!visible) {
      setNotificationsOpen(false);
      setNotificationSettingsError(false);
    }
  }, [visible]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('bug');
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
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
  const sendFeedback = useCallback(async () => {
    if (!isFeedbackSendable(feedbackText) || feedbackSending) return;
    setFeedbackSending(true);
    setFeedbackError(null);
    try {
      hapticLight('select');
      const info = readAppInfo();
      await api.sendFeedback({
        category: feedbackCategory,
        message: feedbackText.trim(),
        app_version: info.appVersion,
        build: info.build,
        platform: info.platform,
      });
      setFeedbackText('');
      setFeedbackOpen(false);
      setFeedbackNotice('의견을 보냈어요. 다음 업데이트에 반영할게요.');
    } catch (err) {
      setFeedbackError(feedbackErrorMessage(err, toUserMessage));
    } finally {
      setFeedbackSending(false);
    }
  }, [api, feedbackCategory, feedbackSending, feedbackText]);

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

  const initial = Array.from((nickname || currentUser?.display_name || '나').trim())[0] || '나';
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
            <Text style={styles.headerTitle}>내 정보</Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="내 정보 닫기"
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={20} color={colors.inkSoft} />
            </PressableScale>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {/* ── 프로필 + 핵심 통계 (맨 위) ─────────────────────── */}
            <View style={styles.group}>
              <View style={styles.profile}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initial}</Text>
                </View>
                <View style={styles.profileText}>
                  {/* 이름 줄에 뱃지 하나만 — 이메일은 아랫줄 전체를 쓴다(잘리지 않게). */}
                  <View style={styles.nameRow}>
                    <Text style={styles.profileName} numberOfLines={1}>
                      {profileName}
                    </Text>
                    {PROFILE_NICKNAME_EDIT_AVAILABLE && userId ? (
                      <PressableScale
                        accessibilityRole="button" accessibilityLabel="닉네임 수정"
                        onPress={() => {
                          setNicknameError(null);
                          setNicknameNotice(false);
                          setNicknameDraft(nickname ?? currentUser?.display_name ?? '');
                        }}
                        disabled={nicknameDraft !== null}
                        style={styles.nicknameEdit}
                      >
                        <Ionicons name="create-outline" color={colors.inkSoft} size={19} />
                      </PressableScale>
                    ) : null}
                    {badge ? (
                      <View style={styles.badgePill}>
                        <Text style={styles.badgePillText}>{badge.emoji} {badge.label}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.profileMeta} numberOfLines={1}>
                    {providerLabel(currentUser?.provider)}
                    {currentUser?.email ? ` · ${currentUser.email}` : ''}
                  </Text>
                </View>
              </View>
              {nicknameDraft !== null ? (
                <View style={styles.nicknameForm}>
                  <Text style={styles.profileMeta}>닉네임 · 최대 {NICKNAME_MAX_LENGTH}자</Text>
                  <TextInput
                    style={styles.nicknameInput}
                    accessibilityLabel="닉네임"
                    placeholder="원하는 닉네임"
                    placeholderTextColor={colors.inkFaint}
                    value={nicknameDraft}
                    editable={!nicknameSaving}
                    onChangeText={(value) => { setNicknameDraft(value); setNicknameError(null); }}
                    returnKeyType="done"
                    maxLength={80}
                    onSubmitEditing={() => void saveNickname()}
                  />
                  <Text style={styles.profileMeta}>땅콩 내 정보에만 표시돼요. 로그인 계정은 그대로예요.</Text>
                  {nicknameError ? (
                    <Text style={styles.statsFailedText} accessibilityLiveRegion="polite">{nicknameError}</Text>
                  ) : null}
                  <View style={styles.nicknameActions}>
                    <Button label="취소" size="sm" variant="ghost" disabled={nicknameSaving}
                      onPress={() => { setNicknameDraft(null); setNicknameError(null); }} />
                    <Button label="닉네임 저장" size="sm" loading={nicknameSaving}
                      disabled={!validNickname || validNickname === nickname} onPress={() => void saveNickname()} />
                  </View>
                </View>
              ) : nicknameNotice ? (
                <Text style={styles.groupNotice} accessibilityLiveRegion="polite">닉네임을 바꿨어요.</Text>
              ) : null}
              <View style={styles.separator} />
              {stats ? (
                <>
                  <View style={styles.statsRow}>
                    <Stat label="저장" value={stats.total} />
                    <View style={styles.statDivider} />
                    <Stat label="가고 싶은 곳" value={stats.before} />
                    <View style={styles.statDivider} />
                    <Stat label="다녀온 곳" value={stats.visited} />
                  </View>
                  <View style={styles.separator} />
                  {/* 도장 깨기 — 두꺼운 카드 대신 한 줄(이름 · 막대 · 숫자). */}
                  <View style={styles.stampRow}>
                    <Text style={styles.stampLabel}>도장 깨기</Text>
                    <View
                      accessibilityRole="progressbar"
                      accessibilityLabel={`도장 깨기 ${stats.visited} / ${stats.total}`}
                      accessibilityValue={{ min: 0, max: 100, now: stampProgress }}
                      style={styles.stampTrack}
                    >
                      <View style={[styles.stampFill, { width: `${stampProgress}%` }]} />
                    </View>
                    <Text style={styles.stampValue}>
                      {stats.visited} / {stats.total}
                    </Text>
                  </View>
                </>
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
            </View>

            {/* ── 게스트: 계정 이어가기 (한 줄) ──────────────────── */}
            {currentUser?.provider === 'guest' && onLinkAccount ? (
              <View style={styles.group}>
                <SettingsRow
                  icon="log-in-outline"
                  title="로그인하고 내 장소 이어가기"
                  chevron
                  onPress={onLinkAccount}
                  disabled={busy}
                />
              </View>
            ) : null}

            {/* ── 앱·이용 설정 ───────────────────────────────────── */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>앱·이용 설정</Text>
              <View style={styles.group}>
                {/* 판매 중이 아니면 '광고 제거' 구매 줄과 복원을 아예 그리지 않는다(무료 출시 빌드). */}
                <SettingsRow
                  icon="sparkles-outline"
                  title="AI 분석 무료"
                  value={quotaText ?? '하루 15회'}
                  chevron={adFreeSaleVisible}
                  onPress={adFreeSaleVisible ? onOpenAdFree : undefined}
                />
                <View style={styles.separator} />
                <SettingsRow icon="help-circle-outline" title="사용법" chevron onPress={onOpenGuide} />
                <View style={styles.separator} />
                {/* 한 줄 의견 — 구글폼 없이 앱 안에서 바로 쌓인다. */}
                <SettingsRow
                  icon="chatbubble-ellipses-outline"
                  title="의견 보내기"
                  value="버그·제안 한 줄"
                  chevron
                  onPress={() => {
                    setFeedbackError(null);
                    setFeedbackNotice(null);
                    setFeedbackOpen(true);
                  }}
                />
                {(onEnableAnalysisAlerts || onToggleAcceptedBanner) ? (
                  <>
                    <View style={styles.separator} />
                    <SettingsRow icon="notifications-outline" title="알림"
                      actionIcon={notificationsOpen ? 'chevron-up' : 'chevron-down'}
                      expanded={notificationsOpen} onPress={() => setNotificationsOpen((open) => !open)} />
                    {notificationsOpen ? (
                      <View style={styles.notificationOptions}>
                        {onToggleAcceptedBanner ? (
                          <View style={styles.row}>
                            <View style={styles.notificationCopy}>
                              <Text style={styles.rowTitle}>공유 접수 배너</Text>
                              <Text style={styles.notificationHint}>링크를 보내면 ‘찾고 있어요’를 보여 줘요.</Text>
                            </View>
                            <Switch accessibilityLabel="공유 접수 배너" value={acceptedBanner}
                              onValueChange={onToggleAcceptedBanner}
                              trackColor={{ false: colors.lineStrong, true: colors.peanut }}
                              thumbColor={colors.white} ios_backgroundColor={colors.lineStrong} />
                          </View>
                        ) : null}
                        {onEnableAnalysisAlerts ? (
                          <>
                            {onToggleAcceptedBanner ? <View style={styles.separator} /> : null}
                            <SettingsRow title="공유 결과 알림"
                              value={analysisAlertPermission === 'granted' ? '켜짐 · 설정'
                                : analysisAlertPermission === 'denied' ? '꺼짐 · 설정'
                                : analysisAlertPermission === 'undetermined' ? '켜기' : '사용 불가'}
                              onPress={analysisAlertPermission === 'unavailable' ? undefined : () => {
                                setNotificationSettingsError(false);
                                if (analysisAlertPermission === 'undetermined') onEnableAnalysisAlerts();
                                else void Linking.openSettings().catch(() => setNotificationSettingsError(true));
                              }} />
                            {notificationSettingsError ? (
                              <Text accessibilityLiveRegion="polite" style={styles.notificationHint}>
                                기기의 설정에서 땅콩 알림을 바꿔 주세요.
                              </Text>
                            ) : null}
                          </>
                        ) : null}
                      </View>
                    ) : null}
                  </>
                ) : null}
                {/* 밝기(#43): 자동(기기 설정)·밝게·어둡게. 지도·시트 팔레트가 바로 바뀐다.
                    긴 설명 대신 지금 고른 값이 한 줄 안에 그대로 보이는 3칸 토글. */}
                <View style={styles.separator} />
                <View style={styles.row}>
                  <Ionicons name={theme.scheme === 'dark' ? 'moon' : 'sunny-outline'} size={19} color={colors.inkSoft} />
                  <Text style={styles.rowTitle}>화면 밝기</Text>
                  <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel="화면 밝기 고르기">
                    {THEME_MODE_OPTIONS.map((option) => {
                      const on = theme.mode === option.value;
                      return (
                        <PressableScale
                          key={option.value}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: on }}
                          accessibilityLabel={`${option.label}, ${option.description}`}
                          hitSlop={8}
                          onPress={() => { hapticLight('select'); theme.setMode(option.value); }}
                          style={[styles.segment, on ? styles.segmentOn : null]}
                        >
                          <Text style={[styles.segmentText, on ? styles.segmentTextOn : null]}>{option.label}</Text>
                        </PressableScale>
                      );
                    })}
                  </View>
                </View>
                <View style={styles.separator} />
                <View style={styles.row}>
                  <Ionicons name="sparkles-outline" size={19} color={colors.inkSoft} />
                  <Text style={styles.rowTitle}>화면 모션</Text>
                  <Switch
                    accessibilityLabel={motion.systemReduceMotion ? '화면 모션, 기기의 동작 줄이기가 켜져 있어요' : '화면 모션'}
                    value={motion.animated}
                    disabled={!motion.ready || motion.systemReduceMotion}
                    onValueChange={motion.toggle}
                    trackColor={{ false: colors.lineStrong, true: colors.peanut }}
                    thumbColor={colors.white}
                    ios_backgroundColor={colors.lineStrong}
                  />
                </View>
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
              {restoreNotice ? <Text style={styles.groupNotice}>{restoreNotice}</Text> : null}
              {feedbackNotice ? (
                <Text style={styles.groupNotice} accessibilityLiveRegion="polite">{feedbackNotice}</Text>
              ) : null}
            </View>

            {/* ── 약관·정책: 카드 없이 한 줄 링크 ──────────────── */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>약관·정책</Text>
              <View style={styles.legalRow}>
                <LegalLinks pages={['privacy', 'terms', 'support']} compact />
              </View>
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {/* ── 계정 ──────────────────────────────────────────── */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupTitle}>계정</Text>
              <View style={styles.group}>
                <SettingsRow
                  icon="log-out-outline"
                  title="로그아웃"
                  busy={signingOut}
                  onPress={confirmSignOut}
                  disabled={busy}
                />
                <View style={styles.separator} />
                <SettingsRow
                  icon="trash-outline"
                  title="계정 및 모든 데이터 삭제"
                  danger
                  busy={deleting}
                  onPress={confirmDelete}
                  disabled={busy}
                />
              </View>
            </View>
          </ScrollView>
        </Animated.View>
      </View>
      {/* '의견 보내기' — 계정 모달 위에 흰 카드로 얹는다(모달을 겹치지 않는다). */}
      {rendered && feedbackOpen ? (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={StyleSheet.absoluteFill}
        >
          <View style={styles.feedbackBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="의견 보내기 닫기" onPress={() => setFeedbackOpen(false)} />
            <View style={[styles.feedbackCard, shadow.floating, { paddingBottom: insets.bottom + spacing.lg }]}>
              <View style={styles.feedbackHeader}>
                <Text style={styles.headerTitle}>의견 보내기</Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="의견 보내기 닫기"
                  onPress={() => setFeedbackOpen(false)}
                  style={styles.closeButton}
                >
                  <Ionicons name="close" size={20} color={colors.inkSoft} />
                </PressableScale>
              </View>
              <Text style={styles.feedbackHint}>한 줄이면 충분해요. 다음 업데이트에 반영할게요.</Text>
              <View style={styles.feedbackChips} accessibilityRole="radiogroup" accessibilityLabel="의견 종류 고르기">
                {FEEDBACK_CATEGORY_OPTIONS.map((option) => {
                  const on = feedbackCategory === option.value;
                  return (
                    <PressableScale
                      key={option.value}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={option.label}
                      onPress={() => { hapticLight('select'); setFeedbackCategory(option.value); }}
                      containerStyle={styles.feedbackChipSlot}
                      style={[styles.feedbackChip, on ? styles.feedbackChipOn : null]}
                    >
                      <Text style={[styles.feedbackChipText, on ? styles.feedbackChipTextOn : null]}>{option.label}</Text>
                    </PressableScale>
                  );
                })}
              </View>
              <TextInput
                value={feedbackText}
                onChangeText={setFeedbackText}
                placeholder="예: 사진이 안 떠요 / 폴더 색을 더 늘려 주세요"
                placeholderTextColor={colors.inkFaint}
                style={styles.feedbackInput}
                multiline
                maxLength={1000}
                textAlignVertical="top"
                accessibilityLabel="의견 내용"
                editable={!feedbackSending}
              />
              {feedbackError ? (
                <Text style={styles.statsFailedText} accessibilityLiveRegion="polite">{feedbackError}</Text>
              ) : null}
              <Button
                label={feedbackSending ? '보내는 중…' : '보내기'}
                fullWidth
                loading={feedbackSending}
                disabled={!isFeedbackSendable(feedbackText) || feedbackSending}
                onPress={() => void sendFeedback()}
              />
              <Text style={styles.feedbackFoot}>이름·이메일은 함께 보내지 않아요. 앱 버전만 같이 남겨요.</Text>
            </View>
          </View>
        </KeyboardAvoidingView>
      ) : null}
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
  expanded,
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
  expanded?: boolean;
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
      accessibilityState={{ disabled, busy, expanded }}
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
    maxHeight: '96%',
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
  content: { paddingHorizontal: spacing.screen, gap: spacing.lg, paddingBottom: spacing.lg },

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
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.title, color: colors.accentDark },
  profileText: { flex: 1, gap: 3 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2 },
  nicknameEdit: { minWidth: touchSize, minHeight: touchSize, alignItems: 'center', justifyContent: 'center' },
  nicknameForm: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.xs },
  nicknameInput: { minHeight: touchSize, borderRadius: radius.md, backgroundColor: colors.surfaceMuted, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  nicknameActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.xs },
  profileName: { ...typography.heading, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  profileMeta: { ...typography.small, fontSize: 12, color: colors.inkSoft, fontWeight: '400' },
  statsRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md },
  stat: { flex: 1, alignItems: 'center', gap: 1 },
  statValue: { ...typography.title, color: colors.ink },
  statLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: colors.line },
  statsLoading: { alignItems: 'center', paddingVertical: spacing.lg },
  statsFailed: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, alignItems: 'flex-start' },
  statsFailedText: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 16 },
  // 도장 깨기 한 줄: 이름 · 얇은 막대 · 숫자.
  stampRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  stampLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '500' },
  stampTrack: { flex: 1, height: 4, borderRadius: radius.pill, backgroundColor: colors.lineStrong, overflow: 'hidden' },
  stampFill: { height: '100%', borderRadius: radius.pill, backgroundColor: colors.peanut },
  stampValue: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  badgePill: {
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  badgePillText: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  notificationOptions: { paddingLeft: spacing.lg, backgroundColor: colors.surface },
  notificationCopy: { flex: 1, minWidth: 0, gap: 2 },
  notificationHint: { ...typography.micro, color: colors.inkSoft },
  rowTitle: { ...typography.subtitle, color: colors.ink, flex: 1 },
  rowTitleDanger: { color: colors.danger },
  rowValue: { ...typography.small, color: colors.inkSoft, maxWidth: '48%', textAlign: 'right' },
  // 화면 밝기 3칸 토글 — 지금 고른 칸만 흰 알약으로 떠 보인다(한 줄 30px).
  segments: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  segment: {
    minHeight: 26,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  segmentOn: { backgroundColor: colors.surface, ...shadow.card },
  segmentText: { ...typography.micro, fontSize: 12, color: colors.inkSoft, fontWeight: '500' },
  segmentTextOn: { color: colors.ink, fontWeight: '700' },
  groupNotice: { ...typography.micro, color: colors.mintDeep, paddingHorizontal: spacing.xs },
  legalRow: { alignItems: 'center', paddingVertical: spacing.xs },
  errorBox: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  errorText: { ...typography.small, color: colors.danger, lineHeight: 18 },
  inactive: { opacity: opacity.disabled },
  // '의견 보내기' 오버레이 — 계정 모달 위에 흰 카드.
  feedbackBackdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  feedbackCard: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.screen,
    gap: spacing.md,
  },
  feedbackHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  feedbackHint: { ...typography.small, color: colors.inkSoft, fontWeight: '400' },
  feedbackChips: { flexDirection: 'row', gap: spacing.xs + 2 },
  // 폭은 바깥 래퍼(containerStyle)가 정한다 — PressableScale 규칙(routeUiFix20261213.test).
  feedbackChipSlot: { flex: 1 },
  feedbackChip: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  feedbackChipOn: { backgroundColor: colors.peanut },
  feedbackChipText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  feedbackChipTextOn: { color: colors.white, fontWeight: '700' },
  feedbackInput: {
    minHeight: 96,
    maxHeight: 160,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
    ...typography.body,
    color: colors.ink,
  },
  feedbackFoot: { ...typography.micro, color: colors.inkFaint, textAlign: 'center', fontWeight: '400' },
});

