import {  useCallback, useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AuthProviders } from '../api/types';
import { LegalLinks } from '../components/LegalLinks';
import { PeanutLottie } from '../components/PeanutLottie';
import { PressableScale } from '../components/PressableScale';
import type { AppleSignInAdapter, GoogleSignInAdapter, OAuthSignInAdapter } from '../services/authProviders';
import { GOOGLE_UNAVAILABLE_MESSAGE } from '../services/authProviders';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/** 브랜드 색. 버튼 배경과 그 위 글자만 이 값을 쓴다(나머지는 화이트 미니멀 토큰). */
const brand = {
  kakao: '#FEE500',
  naver: '#03C75A',
  apple: '#191F28',
} as const;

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
  if (provider === 'apple') return <Ionicons name="logo-apple" size={19} color={colors.white} />;
  if (provider === 'google') return <Ionicons name="logo-google" size={18} color={BRAND_ON_LIGHT} />;
  if (provider === 'kakao') return <Ionicons name="chatbubble" size={17} color={BRAND_ON_LIGHT} />;
  return (
    <View style={styles.naverMark}>
      <Text style={styles.naverMarkText}>N</Text>
    </View>
  );
}

/**
 * 로그인 화면 (issue #4 · 4종 소셜 로그인 · 2026-12-06 비주얼 v2).
 *
 * 10~30대 한국 사용자에게 익숙한 **화이트 미니멀 + 브랜드 컬러 필 버튼** 구성이다.
 * 히어로에는 땅콩 Lottie 가 작게 살아 움직이고, 한 줄 카피가 무엇을 해 주는 앱인지 말한다.
 *
 * - **카카오**: `pinmap://auth/kakao` 딥링크로 인가 코드를 받아 서버가 카카오 API 로 검증.
 * - **네이버**: `pinmap://auth/naver` 딥링크로 인가 코드를 받아 서버가 네이버 API 로 검증.
 * - **Apple**: iOS 에서만 노출(App Store 4.8 — 다른 로그인을 제공하면 Apple 로그인이 필수).
 * - **Google**: 딥링크로 받은 idToken 을 서버가 JWKS 로 검증.
 * - **둘러보기(1초 시작)**: `POST /api/auth/guest`. 닉네임·약관 화면 없이 바로 지도로 들어간다.
 *   초대 링크로 왔으면 가입과 동시에 추천 혜택·파티 참여까지 뒤에서 처리한다.
 * - 하단에 개인정보 처리방침·이용약관·고객센터(서버의 `/privacy`·`/terms`·`/support`).
 *
 * 캐릭터는 이 **브랜드 화면(로그인·스플래시)** 에서만 쓴다. 로그인 뒤 앱 안 화면은
 * 캐릭터 없이 깔끔하게 둔다(designAudit, 2026-12-05 결정).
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
  mode = 'signIn',
  onClose,
}: LoginScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const linking = mode === 'link';
  const startWord = linking ? '이어가기' : '시작하기';
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [kakaoAvailable, setKakaoAvailable] = useState(false);
  const [naverAvailable, setNaverAvailable] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS === 'ios');
  const [googleAvailable, setGoogleAvailable] = useState(false);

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
    <View style={[styles.screen, { paddingTop: insets.top + spacing.lg }]}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {linking && onClose ? (
          <View style={styles.linkHeader}>
            <PressableScale accessibilityRole="button" accessibilityLabel="로그인하지 않고 돌아가기" onPress={onClose} style={styles.closeButton}>
              <Ionicons name="close" size={22} color={colors.inkSoft} />
            </PressableScale>
          </View>
        ) : null}

        <View style={[styles.hero, linking ? styles.heroCompact : null]}>
          <PeanutLottie
            size={linking ? 84 : 112}
            fallback={<View style={{ width: linking ? 84 : 112, height: linking ? 84 : 112 }} />}
            accessibilityLabel="땅콩 캐릭터"
          />
          <Text accessibilityRole="header" style={styles.title}>{linking ? '내 장소 이어가기' : '땅콩'}</Text>
          {linking ? (
            <Text style={styles.linkHint}>게스트로 담은 장소·폴더·사진이 로그인 계정으로 그대로 옮겨져요.</Text>
          ) : (
            <>
              <Text style={styles.tagline}>보고 지나친 맛집, 링크 한 번에 내 지도로</Text>
              <Text style={styles.subline}>인스타·유튜브에서 본 곳, 까먹기 전에 1초 만에 쏙</Text>
            </>
          )}
        </View>

        {notice ? (
          <View style={styles.notice}>
            <Ionicons name="information-circle-outline" size={16} color={colors.inkSoft} />
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        <View style={styles.actions}>
          {kakaoAvailable ? <PressableScale
            accessibilityRole="button"
            accessibilityLabel="카카오로 시작하기"
            accessibilityState={{ busy: busy === 'kakao', disabled: busy !== null }}
            disabled={busy !== null}
            onPress={pressKakao}
            style={[styles.kakaoButton, busy ? styles.inactive : null]}
          >
            {busy === 'kakao' ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <>
                <ProviderMark provider="kakao" />
                <Text style={styles.kakaoText}>{`카카오로 ${startWord}`}</Text>
              </>
            )}
          </PressableScale> : null}

          {naverAvailable ? <PressableScale
            accessibilityRole="button"
            accessibilityLabel="네이버로 시작하기"
            accessibilityState={{ busy: busy === 'naver', disabled: busy !== null }}
            disabled={busy !== null}
            onPress={pressNaver}
            style={[styles.naverButton, busy ? styles.inactive : null]}
          >
            {busy === 'naver' ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <>
                <ProviderMark provider="naver" />
                <Text style={styles.naverText}>{`네이버로 ${startWord}`}</Text>
              </>
            )}
          </PressableScale> : null}

          {appleAvailable ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Apple로 로그인"
              accessibilityState={{ busy: busy === 'apple', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={() => void run('apple', onApple)}
              style={[styles.appleButton, busy ? styles.inactive : null]}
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
          ) : null}

          {googleAvailable ? <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Google로 로그인"
            accessibilityState={{ busy: busy === 'google', disabled: busy !== null }}
            disabled={busy !== null}
            onPress={pressGoogle}
            style={[styles.googleButton, busy ? styles.inactive : null]}
          >
            {busy === 'google' ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <>
                <ProviderMark provider="google" />
                <Text style={styles.googleText}>{linking ? 'Google로 이어가기' : 'Google로 로그인'}</Text>
              </>
            )}
          </PressableScale> : null}
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {!linking && onGuest ? (
          <>
            <View style={styles.divider} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>또는</Text>
              <View style={styles.dividerLine} />
            </View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="로그인 없이 바로 둘러보기"
              accessibilityState={{ busy: busy === 'guest', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={() => void run('guest', onGuest)}
              style={[styles.guestButton, busy ? styles.inactive : null]}
            >
              {busy === 'guest' ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <>
                  <Text style={styles.guestText}>로그인 없이 바로 둘러보기</Text>
                  <Ionicons name="arrow-forward" size={16} color={colors.ink} />
                </>
              )}
            </PressableScale>
            <Text style={styles.guestHint}>게스트로도 저장·공유·파티가 모두 돼요. 나중에 로그인하면 그대로 이어져요.</Text>
          </>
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
    gap: spacing.md,
  },
  linkHeader: { flexDirection: 'row', justifyContent: 'flex-end', paddingTop: spacing.xs },
  closeButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  hero: { alignItems: 'center', paddingTop: spacing.lg, paddingBottom: spacing.sm, gap: 4 },
  heroCompact: { paddingTop: spacing.xs },
  title: { ...typography.display, fontSize: 32, lineHeight: 40, color: colors.ink, letterSpacing: -1.4, marginTop: 2 },
  tagline: {
    ...typography.subtitle,
    color: colors.ink,
    textAlign: 'center',
    lineHeight: 23,
    marginTop: 6,
    letterSpacing: -0.4,
  },
  subline: { ...typography.small, color: colors.inkFaint, textAlign: 'center', lineHeight: 19, letterSpacing: -0.2 },
  linkHint: { ...typography.small, color: colors.inkSoft, textAlign: 'center', marginTop: 6, lineHeight: 20 },
  actions: { gap: spacing.sm, marginTop: spacing.xs },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  noticeText: { ...typography.small, color: colors.inkSoft, flex: 1, lineHeight: 18 },
  kakaoButton: {
    minHeight: 52,
    borderRadius: radius.pill,
    backgroundColor: brand.kakao,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  // 브랜드 바탕 위 글자는 테마와 무관한 고정 어두운 색(다크에서도 읽힌다).
  kakaoText: { ...typography.subtitle, fontSize: 16, color: BRAND_ON_LIGHT, fontWeight: '600' },
  naverButton: {
    minHeight: 52,
    borderRadius: radius.pill,
    backgroundColor: brand.naver,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  naverText: { ...typography.subtitle, fontSize: 16, color: colors.white },
  naverMark: {
    width: 18,
    height: 18,
    borderRadius: 4,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  naverMarkText: { fontSize: 12, fontWeight: '700', color: brand.naver, lineHeight: 15 },
  appleButton: {
    minHeight: 52,
    borderRadius: radius.pill,
    backgroundColor: brand.apple,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  appleText: { ...typography.subtitle, fontSize: 16, color: colors.white },
  googleButton: {
    minHeight: 52,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  googleText: { ...typography.subtitle, fontSize: 16, color: BRAND_ON_LIGHT },
  pressed: { opacity: 0.85 },
  inactive: { opacity: 0.55 },
  errorBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...typography.small, color: colors.danger, lineHeight: 18 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  dividerText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  guestButton: {
    minHeight: 50,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  guestText: { ...typography.subtitle, fontSize: 15, color: colors.ink, fontWeight: '600' },
  guestHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 17 },
  footer: { marginTop: 'auto', alignItems: 'center', gap: 2, paddingTop: spacing.md },
  footerText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 16 },
});
