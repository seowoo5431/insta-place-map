import { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { Button } from './Button';
import { colors, radius, spacing, typography } from '../styles/theme';
import { loadClipboardReader } from '../services/clipboardNative';
import {
  clearPasteDraft,
  loadPasteDraft,
  savePasteDraft,
  type PasteDraft,
} from '../services/pasteDraft';
import {
  checkLinkInput,
  classifyClipboardText,
  clipboardPlacementMessage,
  CAPTION_EXAMPLE,
  SUPPORTED_SOURCES,
} from '../utils/linkInput';
import { clipboardErrorMessage, readClipboard, type ClipboardReader } from '../utils/clipboard';
import type { KeyValueStore } from '../services/motionPreference';

export interface PasteLinkSheetProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (input: { url: string; text: string }) => void;
  /**
   * 저장이 끝나 새 링크를 받을 때 증가시킨다. 링크·캡션을 비우는 유일한 시점이다.
   * (추출 실패·화면 닫기로는 비우지 않는다.)
   */
  clearSignal?: number;
  storage?: KeyValueStore;
  clipboardLoader?: () => ClipboardReader | null;
}

/** 공유 시트를 거치지 않고 직접 링크·캡션을 붙여넣는 화면(웹의 "장소 추출"과 같은 역할). */
export function PasteLinkSheet({
  visible,
  onClose,
  onSubmit,
  clearSignal = 0,
  storage = AsyncStorage,
  clipboardLoader = loadClipboardReader,
}: PasteLinkSheetProps) {
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);
  const draft = useRef<PasteDraft>({ url: '', text: '' });
  const clearSeen = useRef(clearSignal);

  // 마지막 입력을 되살린다(앱을 다시 열어도 유지). 읽지 못하면 빈 칸으로 시작한다.
  useEffect(() => {
    let cancelled = false;
    void loadPasteDraft(storage).then((saved) => {
      if (cancelled) return;
      draft.current = saved;
      setUrl((current) => current || saved.url);
      setText((current) => current || saved.text);
    });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  // 입력이 바뀌면 저장한다(타이핑 중 매 글자 대신 400ms 뒤).
  useEffect(() => {
    draft.current = { url, text };
    const timer = setTimeout(() => {
      void savePasteDraft(storage, { url, text });
    }, 400);
    return () => clearTimeout(timer);
  }, [storage, text, url]);

  // 저장이 끝난 뒤에만 비운다.
  useEffect(() => {
    if (clearSignal === clearSeen.current) return;
    clearSeen.current = clearSignal;
    setUrl('');
    setText('');
    setNotice(null);
    draft.current = { url: '', text: '' };
    void clearPasteDraft(storage);
  }, [clearSignal, storage]);

  const check = checkLinkInput(url);

  const pasteInto = useCallback(
    async (target: 'url' | 'text') => {
      if (pasteBusy) return;
      setPasteBusy(true);
      try {
        const read = await readClipboard(clipboardLoader);
        if (read.status !== 'read') {
          setNotice(clipboardErrorMessage(read.status));
          return;
        }
        const placement = classifyClipboardText(read.text);
        if (target === 'url') {
          if (!placement.url) {
            setNotice('클립보드에 링크가 없어요. 캡션 칸에 넣었으니 링크도 함께 넣어 주세요.');
            if (placement.caption) setText(placement.caption);
            return;
          }
          setUrl(placement.url);
          if (placement.caption && !text.trim()) setText(placement.caption);
          setNotice(clipboardPlacementMessage(placement));
          return;
        }
        setText(placement.caption || read.text);
        setNotice(
          placement.target === 'url' ? '클립보드에는 링크만 있어요. 링크 칸에 넣었어요.' : '캡션 칸에 붙여넣었어요.',
        );
        if (placement.target === 'url') setUrl(placement.url);
      } finally {
        setPasteBusy(false);
      }
    },
    [clipboardLoader, pasteBusy, text],
  );

  const submit = useCallback(() => {
    if (!url.trim() && !text.trim()) {
      setNotice('링크나 캡션 중 하나는 넣어 주세요.');
      return;
    }
    if (check.status === 'error') {
      setNotice(check.message);
      return;
    }
    // 입력은 지우지 않는다 — 저장이 끝나면 `clearSignal`로 비운다.
    onSubmit({ url: check.normalized ?? url, text });
    setNotice(null);
  }, [check, onSubmit, text, url]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="닫기" />
        {/* 키보드가 입력창·버튼을 가리지 않게: KAV + ScrollView(keyboardShouldPersistTaps) */}
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={0}
          style={styles.kav}
        >
          <View style={styles.sheet}>
            <View style={styles.grabber} />
            <View style={styles.headRow}>
              <View style={styles.headText}>
                <Text style={styles.title}>링크 붙여넣기</Text>
                <Text style={styles.subtitle}>공유 메뉴에서 “링크 복사”한 주소를 넣어 주세요.</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.sourceChips}>
                {SUPPORTED_SOURCES.map((source) => (
                  <View key={source.platform} style={styles.sourceChip} accessibilityLabel={`${source.label} 지원`}>
                    <Text style={styles.sourceChipLabel}>{source.label}</Text>
                    <Text style={styles.sourceChipExample} numberOfLines={1}>
                      {source.example}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={styles.labelRow}>
                <Text style={styles.label}>링크</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="클립보드의 링크 붙여넣기"
                  onPress={() => void pasteInto('url')}
                  disabled={pasteBusy}
                  style={({ pressed }) => [styles.pasteButton, pressed ? styles.pastePressed : null]}
                >
                  <Ionicons name="clipboard-outline" size={14} color={colors.accentDark} />
                  <Text style={styles.pasteLabel}>붙여넣기</Text>
                </Pressable>
              </View>
              <TextInput
                value={url}
                onChangeText={(value) => {
                  setUrl(value);
                  setNotice(null);
                }}
                placeholder="https://www.instagram.com/reel/…"
                placeholderTextColor={colors.inkFaint}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[styles.input, check.status === 'error' ? styles.inputError : null]}
                accessibilityLabel="링크 입력"
              />
              {check.status === 'error' || check.status === 'info' ? (
                <View style={[styles.checkRow, check.status === 'error' ? styles.checkError : styles.checkInfo]}>
                  <Ionicons
                    name={check.status === 'error' ? 'alert-circle' : 'information-circle'}
                    size={14}
                    color={check.status === 'error' ? colors.danger : colors.inkSoft}
                  />
                  <View style={styles.checkText}>
                    <Text style={[styles.checkMessage, check.status === 'error' ? styles.checkMessageError : null]}>
                      {check.message}
                    </Text>
                    {check.solution ? <Text style={styles.checkSolution}>{check.solution}</Text> : null}
                  </View>
                </View>
              ) : null}

              <View style={styles.labelRow}>
                <Text style={styles.label}>캡션(선택)</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="클립보드의 캡션 붙여넣기"
                  onPress={() => void pasteInto('text')}
                  disabled={pasteBusy}
                  style={({ pressed }) => [styles.pasteButton, pressed ? styles.pastePressed : null]}
                >
                  <Ionicons name="clipboard-outline" size={14} color={colors.accentDark} />
                  <Text style={styles.pasteLabel}>붙여넣기</Text>
                </Pressable>
              </View>
              <TextInput
                value={text}
                onChangeText={(value) => {
                  setText(value);
                  setNotice(null);
                }}
                placeholder={CAPTION_EXAMPLE}
                placeholderTextColor={colors.inkFaint}
                multiline
                style={[styles.input, styles.inputMultiline]}
                accessibilityLabel="캡션 입력"
              />
              <Text style={styles.hint}>
                캡션에는 가게 이름·동네·메뉴를 함께 넣으면 정확도가 올라가요. 예) {CAPTION_EXAMPLE.replace(/\n/g, ' / ')}
              </Text>

              {notice ? (
                <Text style={styles.notice} accessibilityLiveRegion="polite">
                  {notice}
                </Text>
              ) : null}
            </ScrollView>

            <View style={styles.footer}>
              <Button
                label="초안 만들기"
                onPress={submit}
                disabled={(!url.trim() && !text.trim()) || check.status === 'error'}
                icon="sparkles"
                fullWidth
              />
              <Text style={styles.footerHint}>입력한 내용은 저장이 끝날 때까지 남아 있어요.</Text>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.overlay },
  kav: { justifyContent: 'flex-end', maxHeight: '92%' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
    maxHeight: '100%',
  },
  grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, alignSelf: 'center' },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  headText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  close: { padding: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted },
  body: { gap: spacing.md, paddingBottom: spacing.sm },
  sourceChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sourceChip: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 5,
    maxWidth: '48%',
  },
  sourceChipLabel: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  sourceChipExample: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', fontSize: 10 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  pasteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    minHeight: 32,
  },
  pastePressed: { opacity: 0.7 },
  pasteLabel: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  inputError: { borderColor: colors.danger, backgroundColor: '#FFFBFB' },
  inputMultiline: { minHeight: 92, textAlignVertical: 'top' },
  checkRow: { flexDirection: 'row', gap: 6, padding: spacing.sm, borderRadius: radius.sm, alignItems: 'flex-start' },
  checkError: { backgroundColor: colors.dangerSoft },
  checkInfo: { backgroundColor: colors.surfaceMuted },
  checkText: { flex: 1, gap: 2 },
  checkMessage: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  checkMessageError: { color: colors.danger },
  checkSolution: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 15 },
  hint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', lineHeight: 16 },
  notice: { ...typography.micro, color: colors.warn, lineHeight: 16 },
  footer: { gap: 6 },
  footerHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center' },
});
