import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Linking from 'expo-linking';

import { API_BASE_URL } from '../config';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { LEGAL_LABELS, legalUrl, type LegalPage } from '../utils/legal';
import { AppText as Text } from './AppText';

export interface LegalLinksProps {
  /** 정책 페이지가 있는 서버 주소(기본: 앱의 API 주소). */
  baseUrl?: string;
  /** 링크 위/아래에 붙는 짧은 안내 문구. */
  note?: string;
  /** 보여 줄 문서와 순서. 기본은 개인정보 처리방침 · 이용약관 · 고객 지원. */
  pages?: LegalPage[];
  /** 위 여백을 없앤다(카드 없이 다른 줄 바로 아래에 붙일 때 — 내 정보 화면). */
  compact?: boolean;
}

const DEFAULT_PAGES: LegalPage[] = ['privacy', 'terms', 'support'];

/**
 * 앱에서 여는 정책·지원 링크 (issue #4).
 *
 * App Store/Google Play 심사에서 요구하는 개인정보 처리방침·이용약관·지원 페이지를
 * **서버가 그리는 같은 문서**로 연다(스토어에 넣는 URL과 앱에서 여는 URL이 같다).
 * 페이지를 못 열어도 앱은 그대로 동작한다(조용히 무시).
 */
export function LegalLinks({ baseUrl = API_BASE_URL, note, pages = DEFAULT_PAGES, compact = false }: LegalLinksProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const open = (page: LegalPage) => {
    void Linking.openURL(legalUrl(page, baseUrl)).catch(() => undefined);
  };

  return (
    <View style={[styles.wrap, compact ? styles.wrapCompact : null]}>
      {note ? <Text kind="tight" style={styles.note}>{note}</Text> : null}
      <View style={styles.row}>
        {pages.map((page) => (
          <PressableScale
            key={page}
            accessibilityRole="link"
            accessibilityLabel={`${LEGAL_LABELS[page]} 열기`}
            onPress={() => open(page)}
            style={styles.link}
          >
            <Text kind="tight" style={styles.linkText}>{LEGAL_LABELS[page]}</Text>
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: { alignItems: 'center', gap: spacing.xs, marginTop: spacing.md },
  wrapCompact: { marginTop: 0 },
  note: { ...typography.small, fontSize: 12, color: colors.inkFaint, textAlign: 'center', lineHeight: 17 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
  // 2026-12-17 AI 테스터(현식·지은·민지): 약관 링크가 26~34pt 라 누르기 어려웠다. 44pt 로 맞춘다.
  link: { minHeight: 44, justifyContent: 'center', paddingVertical: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radius.chip, borderCurve: 'continuous' },
  linkText: { ...typography.small, fontSize: 12, color: colors.inkSoft, textDecorationLine: 'underline' },
  pressed: { opacity: 0.6 },
});
