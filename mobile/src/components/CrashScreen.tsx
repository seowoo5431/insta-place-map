/**
 * 진단 화면 — 오류 전문을 **흰 배경에 큰 글씨**로 그대로 보여 주고 '복사' 버튼을 둔다.
 *
 * 2026-12-08 TestFlight 1200 이 시작하자마자 죽었을 때, 원인을 볼 방법이 없었다.
 * 이 화면은 그 자리를 메운다: 앱이 죽지 않고 오류 메시지·JS 스택·컴포넌트 스택을
 * 화면에 띄우고, 한 번에 복사해 채팅으로 보낼 수 있게 한다.
 *
 * - 테마·모션·아이콘 같은 앱 부품에 기대지 않는다(그 부품이 깨진 상황에서도 떠야 한다).
 * - 글자는 길게 눌러 선택할 수 있고, 복사가 실패하면 그 방법을 안내한다.
 */
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { formatCrashReport, type CrashReport } from '../services/crashReport';
import { loadClipboardWriter } from '../services/clipboardNative';
import { writeClipboard } from '../utils/clipboard';

import { fontFamily } from '../theme';
import { AppText as Text } from './AppText';

export interface CrashScreenProps {
  report: CrashReport;
  /** 닫고 앱을 계속 쓴다. 없으면 닫기 버튼을 그리지 않는다. */
  onClose?: () => void;
  /** 제목을 바꾼다(지난 실행에서 남은 기록 등). */
  title?: string;
  /** 머리말 한 줄(언제 났는지 등). */
  note?: string;
}

export function CrashScreen({ report, onClose, title, note }: CrashScreenProps) {
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'failed'>('idle');
  const text = useMemo(() => formatCrashReport(report), [report]);

  const copy = async () => {
    const ok = await writeClipboard(loadClipboardWriter, text);
    setCopyState(ok ? 'done' : 'failed');
  };

  return (
    <View style={styles.screen} accessibilityViewIsModal>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text kind="tight" style={styles.badge}>진단 화면</Text>
        <Text kind="display" style={styles.title}>{title ?? '앱에서 오류가 났어요'}</Text>
        <Text style={styles.hint}>
          {note ?? '앱을 죽이지 않고 오류 내용을 여기 남겼어요. 아래 “오류 내용 복사”를 눌러 채팅에 붙여넣어 주세요.'}
        </Text>
        <View style={styles.card}>
          <Text style={styles.body} selectable>
            {text}
          </Text>
        </View>
        {copyState === 'done' ? <Text style={styles.ok}>복사했어요. 채팅에 붙여넣어 주세요.</Text> : null}
        {copyState === 'failed' ? (
          <Text style={styles.fail}>복사하지 못했어요. 위 글자를 길게 눌러 직접 복사해 주세요.</Text>
        ) : null}
      </ScrollView>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" accessibilityLabel="오류 내용 복사" onPress={() => { void copy(); }} style={styles.primary}>
          <Text kind="tight" style={styles.primaryText}>오류 내용 복사</Text>
        </Pressable>
        {onClose ? (
          <Pressable accessibilityRole="button" accessibilityLabel="닫고 계속 쓰기" onPress={onClose} style={styles.secondary}>
            <Text kind="tight" style={styles.secondaryText}>닫고 계속 쓰기</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

const styles = StyleSheet.create({
  screen: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#FFFFFF',
  },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 72, paddingBottom: 24, gap: 8 },
  badge: { fontSize: 12, fontFamily: fontFamily.bold, letterSpacing: 1, color: '#B4231F' },
  title: { fontSize: 27, lineHeight: 34, fontFamily: fontFamily.bold, color: '#14161A' },
  hint: { fontSize: 15, lineHeight: 22, color: '#4A4F57' },
  card: { marginTop: 8, borderRadius: 12, borderCurve: 'continuous', padding: 16, backgroundColor: '#F4F5F7' },
  body: { fontSize: 13, lineHeight: 19, color: '#14161A', fontFamily: MONO },
  ok: { fontSize: 13, lineHeight: 20, fontFamily: fontFamily.bold, color: '#1B6E3C' },
  fail: { fontSize: 13, lineHeight: 20, fontFamily: fontFamily.bold, color: '#B4231F' },
  actions: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 28,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#DDE0E5',
    backgroundColor: '#FFFFFF',
  },
  primary: { minHeight: 52, borderRadius: 12, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: '#14161A' },
  primaryText: { fontSize: 15, fontFamily: fontFamily.bold, color: '#FFFFFF' },
  secondary: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontSize: 15, fontFamily: fontFamily.medium, color: '#4A4F57' },
});
