import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LegalLinks } from '../components/LegalLinks';
import type { AppleSignInAdapter, GoogleSignInAdapter } from '../services/authProviders';
import { GOOGLE_UNAVAILABLE_MESSAGE } from '../services/authProviders';
import { colors, radius, spacing, typography } from '../styles/theme';

export interface LoginScreenProps {
  /** 각 로그인 시도. 성공하면 `null`, 실패하면 화면에 보여 줄 메시지. */
  onApple: () => Promise<string | null>;
  onGoogle: () => Promise<string | null>;
  onGuest: () => Promise<string | null>;
  /** 로그인 창이 뜨기 전에 버튼을 보여 줄지 판단한다. */
  apple?: AppleSignInAdapter | null;
  google?: GoogleSignInAdapter | null;
  /** 만료·삭제 안내처럼 위쪽에 한 줄로 보여 줄 문장. */
  notice?: string | null;
}

type Busy = 'apple' | 'google' | 'guest' | null;

/**
 * 로그인 화면 (issue #4).
 *
 * - **Apple로 로그인**: iOS 에서만 노출(App Store 4.8 — 다른 로그인을 제공하면 Apple 로그인이 필수).
 * - **Google로 로그인**: 외부 OAuth 가 준 idToken 을 서버가 검증한다. 어댑터가 없으면
 *   연결 안내를 보여 주고 가짜 로그인으로 넘어가지 않는다.
 * - **로그인 없이 체험하기**: `POST /api/auth/guest`. 심사자·첫 사용자가 바로 둘러본다.
 * - 하단에 개인정보 처리방침·이용약관(서버의 `/privacy`·`/terms`).
 */
export function LoginScreen({ onApple, onGoogle, onGuest, apple = null, google = null, notice = null }: LoginScreenProps) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS === 'ios');
  const [googleAvailable, setGoogleAvailable] = useState(false);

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
      if (!cancelled) setGoogleAvailable(available);
    })();
    return () => {
      cancelled = true;
    };
  }, [google]);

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

  const pressGoogle = useCallback(() => {
    if (!googleAvailable) {
      setError(GOOGLE_UNAVAILABLE_MESSAGE);
      return;
    }
    void run('google', onGoogle);
  }, [googleAvailable, onGoogle, run]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.xl }]}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <View style={styles.pin}>
            <Ionicons name="location" size={30} color={colors.white} />
          </View>
          <Text style={styles.title}>핀맵</Text>
          <Text style={styles.subtitle}>인스타에서 본 그곳,{'\n'}내 지도에 핀으로 남겨 두세요.</Text>
        </View>

        {notice ? (
          <View style={styles.notice}>
            <Ionicons name="information-circle-outline" size={16} color={colors.inkSoft} />
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        <View style={styles.actions}>
          {appleAvailable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Apple로 로그인"
              accessibilityState={{ busy: busy === 'apple', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={() => void run('apple', onApple)}
              style={({ pressed }) => [styles.appleButton, pressed && busy === null ? styles.pressed : null, busy ? styles.inactive : null]}
            >
              {busy === 'apple' ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <>
                  <Ionicons name="logo-apple" size={19} color={colors.white} />
                  <Text style={styles.appleText}>Apple로 로그인</Text>
                </>
              )}
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Google로 로그인"
            accessibilityState={{ busy: busy === 'google', disabled: busy !== null }}
            disabled={busy !== null}
            onPress={pressGoogle}
            style={({ pressed }) => [
              styles.googleButton,
              pressed && busy === null ? styles.pressed : null,
              busy ? styles.inactive : null,
            ]}
          >
            {busy === 'google' ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <>
                <Ionicons name="logo-google" size={18} color={colors.ink} />
                <Text style={styles.googleText}>Google로 로그인</Text>
              </>
            )}
          </Pressable>
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <View style={styles.divider}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>또는</Text>
          <View style={styles.dividerLine} />
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="로그인 없이 체험하기"
          accessibilityState={{ busy: busy === 'guest', disabled: busy !== null }}
          disabled={busy !== null}
          onPress={() => void run('guest', onGuest)}
          style={({ pressed }) => [styles.guestButton, pressed && busy === null ? styles.pressed : null, busy ? styles.inactive : null]}
        >
          {busy === 'guest' ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <>
              <Ionicons name="compass-outline" size={17} color={colors.accent} />
              <Text style={styles.guestText}>로그인 없이 체험하기</Text>
            </>
          )}
        </Pressable>
        <Text style={styles.guestHint}>
          체험 계정으로도 장소 저장·공유가 모두 돼요. 나중에 Apple·Google 계정으로 다시 로그인할 수 있어요.
        </Text>

        <View style={styles.footer}>
          <Text style={styles.footerText}>
            계속하면 이용약관과 개인정보 처리방침에 동의하는 것으로 봐요.
          </Text>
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
  pin: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  title: { ...typography.display, fontSize: 30, color: colors.ink },
  subtitle: { ...typography.body, color: colors.inkSoft, textAlign: 'center', lineHeight: 22 },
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
  appleButton: {
    minHeight: 50,
    borderRadius: radius.pill,
    backgroundColor: '#000000',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  appleText: { ...typography.subtitle, fontSize: 16, color: colors.white },
  googleButton: {
    minHeight: 50,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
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
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.xs },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.line },
  dividerText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  guestButton: {
    minHeight: 46,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  guestText: { ...typography.subtitle, color: colors.accentDark },
  guestHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 16 },
  footer: { marginTop: 'auto', alignItems: 'center', gap: 2 },
  footerText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 16 },
});
