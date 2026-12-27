import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AuthProviders } from '../api/types';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { LegalLinks } from '../components/LegalLinks';
import { PressableScale } from '../components/PressableScale';
import type { AppleSignInAdapter, GoogleSignInAdapter, OAuthSignInAdapter } from '../services/authProviders';
import { GOOGLE_UNAVAILABLE_MESSAGE } from '../services/authProviders';
import { useMotionPreference } from '../hooks/useMotionPreference';
import { colors, radius, spacing, typography } from '../theme';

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
  onGuest: () => Promise<string | null>;
  /** 로그인 창이 뜨기 전에 버튼을 보여 줄지 판단한다. */
  kakao?: OAuthSignInAdapter | null;
  naver?: OAuthSignInAdapter | null;
  apple?: AppleSignInAdapter | null;
  google?: GoogleSignInAdapter | null;
  /** 서버에 그 로그인 방식의 키가 설정되어 있는지(`GET /api/meta.auth_providers`). */
  providers?: AuthProviders | null;
  /** 만료·삭제 안내처럼 위쪽에 한 줄로 보여 줄 문장. */
  notice?: string | null;
}

type Busy = 'kakao' | 'naver' | 'apple' | 'google' | 'guest' | null;

/** 버튼 안의 작은 브랜드 표시. 새 아이콘 패키지를 넣지 않고 기존 Ionicons·글자로만 그린다. */
function ProviderMark({ provider }: { provider: 'kakao' | 'naver' | 'apple' | 'google' }) {
  if (provider === 'apple') return <Ionicons name="logo-apple" size={19} color={colors.white} />;
  if (provider === 'google') return <Ionicons name="logo-google" size={18} color={colors.ink} />;
  if (provider === 'kakao') return <Ionicons name="chatbubble" size={17} color={colors.ink} />;
  return (
    <View style={styles.naverMark}>
      <Text style={styles.naverMarkText}>N</Text>
    </View>
  );
}

/**
 * 로그인 화면 (issue #4 · 4종 소셜 로그인).
 *
 * - **카카오**: `pinmap://auth/kakao` 딥링크로 인가 코드를 받아 서버가 카카오 API 로 검증.
 * - **네이버**: `pinmap://auth/naver` 딥링크로 인가 코드를 받아 서버가 네이버 API 로 검증.
 * - **Apple**: iOS 에서만 노출(App Store 4.8 — 다른 로그인을 제공하면 Apple 로그인이 필수).
 * - **Google**: 딥링크로 받은 idToken 을 서버가 JWKS 로 검증.
 * - **둘러보기(1초 시작)**: `POST /api/auth/guest`. 닉네임·약관 화면 없이 바로 지도로 들어간다.
 *   초대 링크로 왔으면 가입과 동시에 추천 혜택·파티 참여까지 뒤에서 처리한다.
 * - 하단에 개인정보 처리방침·이용약관(서버의 `/privacy`·`/terms`).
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
}: LoginScreenProps) {
  const insets = useSafeAreaInsets();
  const motion = useMotionPreference();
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
      const available = apple ? await apple.isAvailable().catch(() => false) : false;
      if (!cancelled) setAppleAvailable(available);
    })();
    return () => {
      cancelled = true;
    };
  }, [apple]);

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
    <View style={[styles.screen, { paddingTop: insets.top + spacing.xl }]}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          {/* 로그인 첫 화면: 0.9초 서 있다가 엉덩이춤을 한 번 추고 숨쉬기로 돌아간다.
              기기 '동작 줄이기'가 켜져 있으면(motion.animated=false) 움직이지 않는다. */}
          <View style={styles.heroPeanut}>
            <PeanutCharacter state="idle" size={96} animated={motion.animated} dance />
          </View>
          <Text style={styles.title}>땅콩</Text>
          <Text style={styles.slogan}>내가 원하는 땅에 콩!</Text>
          <Text style={styles.subtitle}>땅콩으로 나의 지도를{'\n'}완성해 봐요</Text>
        </View>

        {notice ? (
          <View style={styles.notice}>
            <Ionicons name="information-circle-outline" size={16} color={colors.inkSoft} />
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        <View style={styles.quickHead}>
          <Text style={styles.quickTitle}>1초 만에 시작하기</Text>
          <Text style={styles.quickHint}>닉네임·약관 화면 없이 바로 지도로 들어가요</Text>
        </View>

        <View style={styles.actions}>
          <PressableScale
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
                <Text style={styles.kakaoText}>카카오로 시작하기</Text>
              </>
            )}
          </PressableScale>

          <PressableScale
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
                <Text style={styles.naverText}>네이버로 시작하기</Text>
              </>
            )}
          </PressableScale>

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
                  <Text style={styles.appleText}>Apple로 로그인</Text>
                </>
              )}
            </PressableScale>
          ) : null}

          <PressableScale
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
                <Text style={styles.googleText}>Google로 로그인</Text>
              </>
            )}
          </PressableScale>
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="로그인 없이 1초 만에 시작하기"
          accessibilityState={{ busy: busy === 'guest', disabled: busy !== null }}
          disabled={busy !== null}
          onPress={() => void run('guest', onGuest)}
          style={[styles.guestButton, busy ? styles.inactive : null]}
        >
          {busy === 'guest' ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <>
              <PeanutCharacter state="idle" size={26} animated={motion.animated} />
              <Text style={styles.guestText}>로그인 없이 1초 만에 시작</Text>
              <Ionicons name="arrow-forward" size={16} color={colors.onPrimary} />
            </>
          )}
        </PressableScale>
        <Text style={styles.guestHint}>게스트로도 저장·공유·파티가 모두 돼요. 나중에 로그인하면 그대로 이어져요.</Text>

        <View style={styles.footer}>
          <Text style={styles.footerText}>계속하면 이용약관과 개인정보 처리방침에 동의하는 것으로 봐요.</Text>
          <LegalLinks pages={['privacy', 'terms', 'support']} />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xl,
    gap: spacing.lg,
  },
  hero: { alignItems: 'center', gap: spacing.sm, paddingTop: spacing.xl, paddingBottom: spacing.sm },
  // 엉덩이춤(좌우 8px·바운스 5px)과 숨쉬기가 제목과 겹치지 않게 넉넉한 상자를 둔다.
  heroPeanut: { width: 128, height: 116, alignItems: 'center', justifyContent: 'center' },
  brandIcon: {
    width: 116,
    height: 116,
    marginBottom: spacing.sm,
  },
  title: { ...typography.display, fontSize: 30, color: colors.ink, letterSpacing: -1 },
  slogan: { ...typography.subtitle, color: colors.peanutDeep, fontWeight: '800', textAlign: 'center' },
  subtitle: { ...typography.body, color: colors.inkSoft, textAlign: 'center', lineHeight: 22 },
  quickHead: { alignItems: 'center', gap: 2 },
  quickTitle: { ...typography.subtitle, color: colors.ink },
  quickHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  noticeText: { ...typography.small, color: colors.inkSoft, flex: 1, lineHeight: 18 },
  actions: { gap: spacing.sm },
  kakaoButton: {
    minHeight: 52,
    borderRadius: radius.pill,
    backgroundColor: brand.kakao,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  kakaoText: { ...typography.subtitle, fontSize: 16, color: colors.ink, fontWeight: '600' },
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
  googleText: { ...typography.subtitle, fontSize: 16, color: colors.ink },
  pressed: { opacity: 0.85 },
  inactive: { opacity: 0.55 },
  errorBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...typography.small, color: colors.danger, lineHeight: 18 },
  guestButton: {
    minHeight: 54,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  guestText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
  guestHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 17 },
  footer: { marginTop: 'auto', alignItems: 'center', gap: 2 },
  footerText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 16 },
});
