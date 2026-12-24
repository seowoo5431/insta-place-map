import { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { ActivityIndicator, Animated, Easing, Image, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AuthProviders } from '../api/types';
import { LegalLinks } from '../components/LegalLinks';
import { PressableScale } from '../components/PressableScale';
import { useMotionSettings } from '../hooks/useMotionSettings';
import type { AppleSignInAdapter, GoogleSignInAdapter, OAuthSignInAdapter } from '../services/authProviders';
import { GOOGLE_UNAVAILABLE_MESSAGE } from '../services/authProviders';
import { LOGIN_BADGE, LOGIN_HERO_PADDING_TOP, LOGIN_TAGLINE, SPLASH_TITLE } from '../components/splash/loginArt';
import { loginRevealTotalMs, revealWindow } from '../components/splash/splashTiming';
import { opacity, radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

import { STANDARD_EASING } from '../theme/easing';

/** 브랜드 색. 버튼 배경과 그 위 글자만 이 값을 쓴다(나머지는 화이트 미니멀 토큰). */
const brand = {
  kakao: '#FEE500',
  naver: '#03C75A',
  apple: '#191F28',
} as const;

/**
 * 첫 화면 인트로(스플래시)와 로그인 화면의 이음새.
 *
 * - `playing`: 인트로가 화면을 덮고 있다. 로그인 화면은 내용을 숨긴 채 기다린다.
 * - `revealing`: 땅콩이가 히어로 자리로 내려앉기 시작했다. 배지·제목·버튼이 시차를 두고 뜬다.
 * - `landed`: 인트로가 끝났다(또는 인트로 없이 바로 연 화면). 모든 내용을 그대로 보여 준다.
 */
export type LoginIntroPhase = 'playing' | 'revealing' | 'landed';

export interface LoginScreenProps {
  /** 각 로그인 시도. 성공하면 `null`, 실패하면 화면에 보여 줄 메시지. */
  onKakao: () => Promise<string | null>;
  onNaver: () => Promise<string | null>;
  onApple: () => Promise<string | null>;
  onGoogle: () => Promise<string | null>;
  /** 둘러보기(게스트). 이어가기 모드에서는 쓰지 않는다. */
  onGuest?: () => Promise<string | null>;
  /** 로그인 창이 뜨기 전에 버튼을 보여 줄지 판단한다. */
  kakao?: OAuthSignInAdapter | null;
  naver?: OAuthSignInAdapter | null;
  apple?: AppleSignInAdapter | null;
  google?: GoogleSignInAdapter | null;
  /** 서버에 그 로그인 방식의 키가 설정되어 있는지(`GET /api/meta.auth_providers`). */
  providers?: AuthProviders | null;
  /** 만료·삭제 안내처럼 위쪽에 한 줄로 보여 줄 문장. */
  notice?: string | null;
  /** 첫 화면 인트로의 진행 상태(기본 `landed` — 인트로 없이 바로 열 때). */
  introPhase?: LoginIntroPhase;
  /**
   * `link`: 이미 게스트로 쓰던 사람이 로그인해 저장한 장소를 이어가는 화면.
   * 둘러보기 버튼을 숨기고, 닫기(X)와 이어가기 문구를 쓴다.
   */
  mode?: 'signIn' | 'link';
  /** 링크 모드에서 위쪽 X. 없으면 닫기 버튼을 그리지 않는다. */
  onClose?: () => void;
}

type Busy = 'kakao' | 'naver' | 'apple' | 'google' | 'guest' | null;

/**
 * 브랜드 바탕(흰 구글·노란 카카오) 위 글자·아이콘 색.
 * 테마 토큰(`colors.ink`)은 다크에서 흰색이라 노란/흰 바탕에서 사라진다(대비 1.1:1).
 */
const BRAND_ON_LIGHT = '#191F28';

/** 버튼 안의 작은 브랜드 표시. 새 아이콘 패키지를 넣지 않고 기존 Ionicons·글자로만 그린다. */
function ProviderMark({ provider }: { provider: 'kakao' | 'naver' | 'apple' | 'google' }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (provider === 'apple') return <Ionicons name="logo-apple" size={20} color={colors.white} />;
  if (provider === 'google') return <Ionicons name="logo-google" size={20} color={BRAND_ON_LIGHT} />;
  if (provider === 'kakao') return <Ionicons name="chatbubble" size={16} color={BRAND_ON_LIGHT} />;
  return (
    <View style={styles.naverMark}>
      <Text style={styles.naverMarkText}>N</Text>
    </View>
  );
}

/**
 * 로그인 화면 (issue #4 · 4종 소셜 로그인 · 2026-12-08 비주얼 v3).
 *
 * 10~30대 한국 사용자에게 익숙한 **화이트 미니멀 + 브랜드 컬러 필 버튼** 구성이다.
 * 맨 위에 배지(`링크로 담는 맛집 지도`) → `땅콩` → 한 줄 설명 → 빼꼼 땅콩 마크가 이어진다. 첫 실행에서는
 * 이 화면이 **흰 첫 화면에서 이어지는 장면**이라(`introPhase`) 배지·제목·버튼이 시차를
 * 두고 떠오른다 — 흰 화면이 걷히는 자리에서 나머지가 나타난다.
 *
 * - **카카오**: `pinmap://auth/kakao` 딥링크로 인가 코드를 받아 서버가 카카오 API 로 검증.
 * - **네이버**: `pinmap://auth/naver` 딥링크로 인가 코드를 받아 서버가 네이버 API 로 검증.
 * - **Apple**: iOS 에서만 노출(App Store 4.8 — 다른 로그인을 제공하면 Apple 로그인이 필수).
 * - **Google**: 딥링크로 받은 idToken 을 서버가 JWKS 로 검증.
 * - **둘러보기(1초 시작)**: `POST /api/auth/guest`. 닉네임·약관 화면 없이 바로 지도로 들어간다.
 *   초대 링크로 왔어도 따로 할 일 없이 바로 지도로 들어간다.
 * - 하단에 개인정보 처리방침·이용약관·고객센터(서버의 `/privacy`·`/terms`·`/support`).
 *
 * 2026-12-14 서우 님 요청으로 **앱을 켤 때 땅콩 캐릭터는 어디에도 나오지 않는다**(첫 화면·
 * 로그인 모두). 브랜드는 문구와 앱 아이콘으로만 보여 준다(designAudit).
 * 2026-12-24 서우 님이 로그인 화면에 한해 "C. 빼꼼 땅콩 마크"를 직접 골라, 한 줄 설명과
 * 버튼 사이 빈 자리에 앱 아이콘(빼꼼 땅콩)을 작은 둥근 사각형으로 담는다. 첫 화면 인트로는
 * 그림 없는 흰 바탕 그대로다.
 *
 * 어댑터가 없거나 서버에 키가 없으면 버튼은 그대로 두되 눌렀을 때 안내 문장을 보여 준다
 * (가짜 로그인으로 넘어가지 않게).
 */
export function LoginScreen({
  onKakao,
  onNaver,
  onApple,
  onGoogle,
  onGuest,
  kakao = null,
  naver = null,
  apple = null,
  google = null,
  providers = null,
  notice = null,
  introPhase = 'landed',
  mode = 'signIn',
  onClose,
}: LoginScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const linking = mode === 'link';
  const startWord = linking ? '이어가기' : '시작하기';
  const insets = useSafeAreaInsets();
  const { animated } = useMotionSettings();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [kakaoAvailable, setKakaoAvailable] = useState(false);
  const [naverAvailable, setNaverAvailable] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS === 'ios');
  const [googleAvailable, setGoogleAvailable] = useState(false);

  // 첫 화면 인트로와 이어지는 등장: 0 → 1 마스터 시계 하나로 요소마다 시차를 만든다.
  const revealClock = useRef(new Animated.Value(introPhase === 'landed' ? 1 : 0)).current;
  // 등장이 이미 시작됐는지 기억한다. 한 번 시작하면 인트로가 끝(introPhase='landed')나도
  // 중간에 멈추지 않고 끝(1.0)까지 이어 간다.
  // 2026-12-24: 스플래시 페이드(200ms)가 끝나는 순간 cleanup 의 run.stop() 이 걸려
  // 등장이 frame 12에서 멈췄고, 네이버(0.845)·Apple(0.540)·Google(0.232) 버튼이 반투명으로 굳었다.
  const revealStarted = useRef(false);

  useEffect(() => {
    if (introPhase === 'landed') {
      // 인트로 없이 바로 연 화면(모달·복귀·모션 끔)만 즉시 완성한다.
      if (!revealStarted.current) revealClock.setValue(1);
      return undefined;
    }
    if (introPhase !== 'revealing') return undefined;
    if (!animated) {
      revealStarted.current = true;
      revealClock.setValue(1);
      return undefined;
    }
    if (revealStarted.current) return undefined;
    revealStarted.current = true;
    Animated.timing(revealClock, {
      toValue: 1,
      duration: loginRevealTotalMs(),
      easing: STANDARD_EASING,
      useNativeDriver: true,
    }).start();
    // cleanup 에서 stop() 하지 않는다 — 인트로가 끝나도 등장은 끝까지 이어져야 한다.
    return undefined;
  }, [animated, introPhase, revealClock]);

  const reveal = useMemo(() => {
    const step = (index: number) => {
      const [start, end] = revealWindow(index);
      return {
        opacity: revealClock.interpolate({ inputRange: [start, end], outputRange: [0, 1], extrapolate: 'clamp' }),
        transform: [
          { translateY: revealClock.interpolate({ inputRange: [start, end], outputRange: [12, 0], extrapolate: 'clamp' }) },
        ],
      } as const;
    };
    return {
      badge: step(0),
      title: step(1),
      subtitle: step(2),
      mark: step(3),
      kakao: step(4),
      naver: step(5),
      apple: step(6),
      google: step(7),
      guest: step(8),
    };
  }, [revealClock]);

  // 서버에 키가 설정되지 않았으면(providers가 false) 앱에 client id가 있어도 안내로 끝낸다.
  useEffect(() => {
    setKakaoAvailable(Boolean(kakao?.isAvailable()) && providers?.kakao !== false);
  }, [kakao, providers]);

  useEffect(() => {
    setNaverAvailable(Boolean(naver?.isAvailable()) && providers?.naver !== false);
  }, [naver, providers]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
    const available = apple && providers?.apple !== false ? await apple.isAvailable().catch(() => false) : false;
      if (!cancelled) setAppleAvailable(available);
    })();
    return () => {
      cancelled = true;
    };
  }, [apple, providers?.apple]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!google) {
        setGoogleAvailable(false);
        return;
      }
      const available = await Promise.resolve(google.isAvailable()).catch(() => false);
      if (!cancelled) setGoogleAvailable(available && providers?.google !== false);
    })();
    return () => {
      cancelled = true;
    };
  }, [google, providers]);

  const run = useCallback(
    async (kind: Exclude<Busy, null>, handler: () => Promise<string | null>) => {
      if (busy) return;
      setBusy(kind);
      setError(null);
      try {
        const message = await handler();
        if (message) setError(message);
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );

  const pressKakao = useCallback(() => {
    if (!kakaoAvailable) {
      setError('카카오 로그인이 아직 준비되지 않았어요. 다른 방법으로 로그인해 주세요.');
      return;
    }
    void run('kakao', onKakao);
  }, [kakaoAvailable, onKakao, run]);

  const pressNaver = useCallback(() => {
    if (!naverAvailable) {
      setError('네이버 로그인이 아직 준비되지 않았어요. 다른 방법으로 로그인해 주세요.');
      return;
    }
    void run('naver', onNaver);
  }, [naverAvailable, onNaver, run]);

  const pressGoogle = useCallback(() => {
    if (!googleAvailable) {
      setError(GOOGLE_UNAVAILABLE_MESSAGE);
      return;
    }
    void run('google', onGoogle);
  }, [googleAvailable, onGoogle, run]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + LOGIN_HERO_PADDING_TOP }]}>
      <ScrollView keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} showsVerticalScrollIndicator={false}>
        {linking && onClose ? (
          <View style={styles.linkHeader}>
            <PressableScale accessibilityRole="button" accessibilityLabel="로그인하지 않고 돌아가기" onPress={onClose} style={styles.closeButton}>
              <Ionicons name="close" size={24} color={colors.inkSoft} />
            </PressableScale>
          </View>
        ) : null}

        <View style={styles.hero}>
          {linking ? (
            <>
              <Text accessibilityRole="header" style={styles.title}>내 장소 이어가기</Text>
              <Text style={styles.linkHint}>게스트 기록은 로그인 계정으로 그대로 옮겨져요</Text>
            </>
          ) : (
            <>
              <Animated.View style={[styles.badge, reveal.badge]}>
                <Text style={styles.badgeText}>{LOGIN_BADGE}</Text>
              </Animated.View>
              <Animated.Text accessibilityRole="header" style={[styles.title, reveal.title]}>
                {SPLASH_TITLE}
              </Animated.Text>
              <Animated.Text style={[styles.tagline, reveal.subtitle]}>{LOGIN_TAGLINE}</Animated.Text>
            </>
          )}
        </View>

        {notice ? (
          <View style={styles.notice}>
            <Ionicons name="information-circle-outline" size={16} color={colors.inkSoft} />
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        {/* 설명과 버튼 사이를 띄워 버튼을 엄지 닿는 아래쪽에 둔다(갈 곳이 분명한 화면). */}
        {linking ? (
          <View style={styles.spacer} />
        ) : (
          // 2026-12-24 서우 님 선택 "C. 빼꼼 땅콩 마크" — 빈 자리를 앱 아이콘(빼꼼 땅콩)으로 채운다.
          <View style={styles.markSlot}>
            <Animated.View style={[styles.mark, reveal.mark]}>
              <View style={styles.markFrame}>
                <Image
                  source={require('../../assets/icon.png')}
                  style={styles.markImage}
                  resizeMode="cover"
                  accessible={false}
                  accessibilityIgnoresInvertColors
                />
              </View>
            </Animated.View>
          </View>
        )}

        <View style={styles.actions}>
          {kakaoAvailable ? <Animated.View style={reveal.kakao}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="카카오로 시작하기"
              accessibilityState={{ busy: busy === 'kakao', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={pressKakao}
              style={[styles.kakaoButton, busy && busy !== 'guest' ? styles.inactive : null]}
            >
              {busy === 'kakao' ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <>
                  <ProviderMark provider="kakao" />
                  <Text style={styles.kakaoText}>{`카카오로 ${startWord}`}</Text>
                </>
              )}
            </PressableScale>
          </Animated.View> : null}

          {naverAvailable ? <Animated.View style={reveal.naver}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="네이버로 시작하기"
              accessibilityState={{ busy: busy === 'naver', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={pressNaver}
              style={[styles.naverButton, busy && busy !== 'guest' ? styles.inactive : null]}
            >
              {busy === 'naver' ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <>
                  <ProviderMark provider="naver" />
                  <Text style={styles.naverText}>{`네이버로 ${startWord}`}</Text>
                </>
              )}
            </PressableScale>
          </Animated.View> : null}

          {appleAvailable ? (
            <Animated.View style={reveal.apple}>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="Apple로 로그인"
                accessibilityState={{ busy: busy === 'apple', disabled: busy !== null }}
                disabled={busy !== null}
                onPress={() => void run('apple', onApple)}
                style={[styles.appleButton, busy && busy !== 'guest' ? styles.inactive : null]}
              >
                {busy === 'apple' ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <>
                    <ProviderMark provider="apple" />
                    <Text style={styles.appleText}>{linking ? 'Apple로 이어가기' : 'Apple로 로그인'}</Text>
                  </>
                )}
              </PressableScale>
            </Animated.View>
          ) : null}

          {googleAvailable ? <Animated.View style={reveal.google}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Google로 로그인"
              accessibilityState={{ busy: busy === 'google', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={pressGoogle}
              style={[styles.googleButton, busy && busy !== 'guest' ? styles.inactive : null]}
            >
              {busy === 'google' ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <>
                  <ProviderMark provider="google" />
                  <Text style={styles.googleText}>{linking ? 'Google로 이어가기' : 'Google로 로그인'}</Text>
                </>
              )}
            </PressableScale>
          </Animated.View> : null}
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {!linking && onGuest ? (
          <Animated.View style={reveal.guest}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="둘러보기"
              accessibilityHint="로그인 없이 바로 시작해요"
              accessibilityState={{ busy: busy === 'guest', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={() => void run('guest', onGuest)}
              style={styles.guestButton}
            >
              {busy === 'guest' ? (
                // 2026-12-17 AI 테스터(민지): 게스트 진입 때 화면 전체가 반쯤 회색으로 굳은 채
                // 스피너만 돌아 '멈춘 화면'처럼 보였다. 누른 버튼 자리에서 무엇을 하는지 글로 알린다.
                <>
                  <ActivityIndicator size="small" color={colors.inkSoft} />
                  <Text style={styles.guestText}>지도 여는 중…</Text>
                </>
              ) : (
                <>
                  <Text style={styles.guestText}>둘러보기</Text>
                  <Ionicons name="arrow-forward" size={16} color={colors.inkFaint} />
                </>
              )}
            </PressableScale>
          </Animated.View>
        ) : null}

        <View style={styles.footer}>
          <Text style={styles.footerText}>계속하면 이용약관과 개인정보 처리방침에 동의하는 것으로 봐요.</Text>
          <LegalLinks pages={['privacy', 'terms', 'support']} />
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xl,
  },
  linkHeader: { flexDirection: 'row', justifyContent: 'flex-end', paddingTop: spacing.xs },
  closeButton: { width: 44, height: 44, borderRadius: radius.control, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  hero: { alignItems: 'center' },
  badge: {
    marginTop: spacing.lg,
    minHeight: 24,
    paddingHorizontal: spacing.md,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.peanutSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { ...typography.caption, fontSize: 12, fontFamily: fontFamily.medium, color: colors.accent },
  title: { ...typography.display, color: colors.ink, marginTop: spacing.sm },
  tagline: { ...typography.small, color: colors.inkFaint, textAlign: 'center', marginTop: 4 },
  linkHint: { ...typography.small, color: colors.inkSoft, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  spacer: { flexGrow: 1, minHeight: spacing.xl },
  markSlot: { flexGrow: 1, minHeight: spacing.xl, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.lg },
  mark: { width: 76, height: 76, borderRadius: 22, borderCurve: 'continuous', backgroundColor: colors.surface, ...shadow.md },
  markFrame: { flex: 1, borderRadius: 22, borderCurve: 'continuous', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  markImage: { width: '100%', height: '100%' },
  actions: { gap: spacing.sm, marginTop: spacing.md },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  noticeText: { ...typography.small, color: colors.inkSoft, flex: 1, lineHeight: 18 },
  kakaoButton: {
    minHeight: 52,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: brand.kakao,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  // 브랜드 바탕 위 글자는 테마와 무관한 고정 어두운 색(다크에서도 읽힌다).
  kakaoText: { ...typography.heading, fontSize: 15, color: BRAND_ON_LIGHT, fontFamily: fontFamily.medium },
  naverButton: {
    minHeight: 52,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: brand.naver,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  naverText: { ...typography.heading, fontSize: 15, color: colors.white },
  naverMark: {
    width: 20,
    height: 20,
    borderRadius: 8, borderCurve: 'continuous',
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  naverMarkText: { fontSize: 12, fontFamily: fontFamily.bold, color: brand.naver, lineHeight: 15 },
  appleButton: {
    minHeight: 52,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: brand.apple,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  appleText: { ...typography.heading, fontSize: 15, color: colors.white },
  googleButton: {
    minHeight: 52,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  googleText: { ...typography.heading, fontSize: 15, color: BRAND_ON_LIGHT },
  pressed: { opacity: 0.85 },
  inactive: { opacity: opacity.disabled },
  errorBox: {
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...typography.small, color: colors.danger, lineHeight: 18 },
  guestButton: {
    minHeight: 44,
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  guestText: { ...typography.small, color: colors.inkFaint, fontFamily: fontFamily.medium },
  guestHint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, textAlign: 'center', lineHeight: 17, marginTop: spacing.xs },
  footer: { marginTop: spacing.lg, alignItems: 'center', gap: 2, paddingTop: spacing.md },
  footerText: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, textAlign: 'center', lineHeight: 16 },
});
