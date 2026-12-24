import {  useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { Button } from './Button';
import { PressableScale } from './PressableScale';
import { FadeView } from './FadeView';
import { PlaceSearchPanel } from './PlaceSearchPanel';
import { SegmentedControl } from './SegmentedControl';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { layout, radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { ADD_PLACE_TABS, type AddPlaceTab } from '../utils/placeSearch';
import type { ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { loadClipboardReader } from '../services/clipboardNative';
import {
  clearPasteDraft,
  loadPasteDraft,
  savePasteDraft,
  type PasteDraft,
} from '../services/pasteDraft';
import { checkLinkInput, classifyClipboardText, CAPTION_EXAMPLE, SUPPORTED_SOURCES } from '../utils/linkInput';
import { clipboardErrorMessage, readClipboard, type ClipboardReader } from '../utils/clipboard';
import { SAVE_LABELS } from '../utils/savePath';
import type { KeyValueStore } from '../services/motionPreference';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface PasteLinkSheetProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (input: { url: string; text: string }) => void;
  /**
   * 저장이 끝나 새 링크를 받을 때 증가시킨다. 링크·캡션을 비우는 유일한 시점이다.
   * (추출 실패·화면 닫기로는 비우지 않는다.)
   */
  clearSignal?: number;
  /** 홈의 명시적인 붙여넣기 버튼을 눌렀을 때만 증가한다. */
  /** 지도에서 검색으로 담기를 열 때 넘긴 가게 이름이나 주소. */
  initialSearchQuery?: string | null;
  /** 캡처(스크린샷) 여러 장을 한 번에 담는 화면으로 이동. 없으면 버튼을 숨긴다. */
  onOpenCapture?: () => void;
  /** 직접 검색 탭이 쓸 API(검색·저장·누적 개수). 없으면 탭을 숨긴다. */
  api?: Pick<ApiClient, 'searchPlaces' | 'createPlace' | 'getMe'>;
  /** 직접 검색으로 저장이 끝났다. 홈 목록을 새로고침한다. */
  onPlaceSaved?: (place: Place) => void;
  storage?: KeyValueStore;
  clipboardLoader?: () => ClipboardReader | null;
}

/**
 * 공유 시트를 거치지 않고 직접 링크를 붙여넣는 화면.
 *
 * 홈에서 "담기"를 누르고, 링크가 비어 있으면 주 버튼 한 번으로 붙여넣고 장소를 찾는다.
 * 캡션 입력은 필요할 때만 펼쳐서, 처음 보이는 화면에 글자를 최소로 둔다.
 */
export function PasteLinkSheet({
  visible,
  onClose,
  onSubmit,
  clearSignal = 0,
  initialSearchQuery = null,
  onOpenCapture,
  api,
  onPlaceSaved,
  storage = AsyncStorage,
  clipboardLoader = loadClipboardReader,
}: PasteLinkSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const narrow = screenWidth < layout.narrowWidth;
  const short = screenHeight < layout.shortHeight;
  const [tab, setTab] = useState<AddPlaceTab>('link');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  /** 같은 문구를 다시 안내해도 화면이 다시 떠오르게 하는 번호(빈 링크 버튼 재탭 피드백). */
  const [noticeNonce, setNoticeNonce] = useState(0);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [captionOpen, setCaptionOpen] = useState(false);
  const draft = useRef<PasteDraft>({ url: '', text: '' });
  const clearSeen = useRef(clearSignal);

  useEffect(() => {
    if (!visible) return;
    setTab(initialSearchQuery !== null && api ? 'search' : 'link');
    setNotice(null);
  }, [api, initialSearchQuery, visible]);

  /**
   * 닫기 전 마지막 입력을 **즉시** 저장한다.
   * 디바운스(400ms) 안에 닫으면 마지막 몇 글자가 사라지던 문제를 막는다.
   */
  const flushDraft = useCallback(() => {
    const latest = draft.current;
    void savePasteDraft(storage, { url: latest.url, text: latest.text });
  }, [storage]);

  /** 모든 닫기 경로(X·바깥 탭·기기 뒤로)가 이 문을 지난다. */
  const close = useCallback(() => {
    flushDraft();
    onClose();
  }, [flushDraft, onClose]);
  /**
   * 시트가 닫힌 **뒤에** 실행할 일(예: 캡처로 담기 열기).
   *
   * iOS 에서 Modal 을 닫는 같은 프레임에 다음 전체화면을 열면, 닫히던 빈 모달 창이
   * 위에 남아 새 화면의 터치(캡처 화면 X 등)를 삼킨다. 그래서 iOS 는 Modal 의
   * `onDismiss`, 안드로이드는 짧은 지연(180ms)으로 한 박자 뒤에 연다.
   */
  const pendingAfterClose = useRef<(() => void) | null>(null);
  const runPendingAfterClose = useCallback(() => {
    const action = pendingAfterClose.current;
    pendingAfterClose.current = null;
    action?.();
  }, []);
  const afterClose = useCallback(
    (action: () => void) => {
      pendingAfterClose.current = action;
      close();
      setTimeout(runPendingAfterClose, Platform.OS === 'ios' ? 500 : 180);
    },
    [close, runPendingAfterClose],
  );

  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose: close });
  // 마지막 입력을 되살린다(앱을 다시 열어도 유지). 읽지 못하면 빈 칸으로 시작한다.
  useEffect(() => {
    let cancelled = false;
    void loadPasteDraft(storage).then((saved) => {
      if (cancelled) return;
      draft.current = saved;
      setUrl((current) => current || saved.url);
      setText((current) => current || saved.text);
      if (saved.text) setCaptionOpen(true);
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
    setCaptionOpen(false);
    draft.current = { url: '', text: '' };
    void clearPasteDraft(storage);
  }, [clearSignal, storage]);

  const check = checkLinkInput(url);
  const hasInput = Boolean(url.trim() || text.trim());
  const searchTab = tab === 'search' && Boolean(api);

  /** 안내 문구를 띄운다. 같은 문구라도 번호를 올려 다시 재생되게 한다(반응이 없는 것처럼 보이지 않게). */
  const showNotice = useCallback((message: string | null) => {
    setNotice(message);
    if (message) setNoticeNonce((value) => value + 1);
  }, []);

  const submit = useCallback(() => {
    if (!url.trim() && !text.trim()) {
      showNotice('링크나 캡션 중 하나는 넣어 주세요.');
      return;
    }
    if (check.status === 'error') {
      showNotice(check.message);
      return;
    }
    // 입력은 지우지 않는다 — 저장이 끝나면 `clearSignal`로 비운다.
    afterClose(() => onSubmit({ url: check.normalized ?? url, text }));
    setNotice(null);
  }, [afterClose, check, onSubmit, showNotice, text, url]);

  /** 클립보드에서 링크·캡션을 읽어 칸에 채운다. */
  const fillFromClipboard = useCallback(async (): Promise<{ url: string; text: string } | null> => {
    if (pasteBusy) return null;
    setPasteBusy(true);
    try {
      const read = await readClipboard(clipboardLoader);
      if (read.status !== 'read') {
        showNotice(clipboardErrorMessage(read.status));
        return null;
      }
      const placement = classifyClipboardText(read.text);
      if (!placement.url) {
        const caption = placement.caption || read.text;
        draft.current = { ...draft.current, text: caption };
        setText(caption);
        setCaptionOpen(true);
        showNotice('링크가 없어 캡션 칸에 넣었어요. 링크도 함께 넣어 주세요.');
        return null;
      }
      const nextCheck = checkLinkInput(placement.url);
      const nextText = placement.caption || text;
      draft.current = { ...draft.current, url: placement.url };
      setUrl(placement.url);
      if (placement.caption) {
        draft.current = { ...draft.current, text: placement.caption };
        setText(placement.caption);
        setCaptionOpen(true);
      }
      if (nextCheck.status === 'error') {
        showNotice(nextCheck.message);
        return null;
      }
      return { url: nextCheck.normalized ?? placement.url, text: nextText };
    } finally {
      setPasteBusy(false);
    }
  }, [clipboardLoader, pasteBusy, showNotice, text]);

  /** 캡션 칸의 "붙여넣기": 클립보드 글자를 그대로 넣는다. */
  const pasteCaption = useCallback(async () => {
    if (pasteBusy) return;
    setPasteBusy(true);
    try {
      const read = await readClipboard(clipboardLoader);
      if (read.status !== 'read') {
        showNotice(clipboardErrorMessage(read.status));
        return;
      }
      const placement = classifyClipboardText(read.text);
      const caption = placement.caption || read.text;
      const nextUrl = placement.url && !url.trim() ? placement.url : null;
      draft.current = { ...draft.current, text: caption, ...(nextUrl ? { url: nextUrl } : {}) };
      setText(caption);
      if (nextUrl) setUrl(nextUrl);
      showNotice('캡션 칸에 붙여넣었어요.');
    } finally {
      setPasteBusy(false);
    }
  }, [clipboardLoader, pasteBusy, showNotice, url]);

  /** 링크 칸의 "붙여넣기": 채우기만 한다. */
  const pasteUrl = useCallback(async () => {
    const filled = await fillFromClipboard();
    if (filled) showNotice('클립보드의 링크를 넣었어요.');
  }, [fillFromClipboard, showNotice]);

  /** 링크가 비어 있을 때 주 버튼: 붙여넣기와 초안 만들기를 한 번에 끝낸다. */
  const pasteAndDraft = useCallback(async () => {
    const filled = await fillFromClipboard();
    if (!filled) return;
    afterClose(() => onSubmit(filled));
    setNotice(null);
  }, [afterClose, fillFromClipboard, onSubmit]);

  const primaryLabel = hasInput ? SAVE_LABELS.draft : SAVE_LABELS.pasteAndDraft;
  const sources = narrow ? '인스타그램 · 유튜브 · 네이버 지도 등' : SUPPORTED_SOURCES.map((source) => source.label).join(' · ');

  return (
    <Modal
      visible={rendered}
      animationType="none"
      transparent
      onRequestClose={close}
      onDismiss={runPendingAfterClose}
    >
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="닫기" />
        </Animated.View>
        {/* 키보드가 입력창·버튼을 가리지 않게: KAV + ScrollView(keyboardShouldPersistTaps) */}
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={0}
          style={[styles.kav, short && styles.kavShort]}
        >
          <Animated.View style={[styles.sheet, {
            paddingHorizontal: narrow ? spacing.md : spacing.screen,
            paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.sm),
          }, sheetStyle]}>
            <View style={styles.grabber} {...panHandlers} />
            <View style={styles.headRow}>
              <Text kind="display" style={styles.title}>땅콩 담기</Text>
              {onOpenCapture ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="캡처(스크린샷) 여러 장으로 담기"
                  onPress={() => afterClose(onOpenCapture)}
                  style={styles.captureLink}
                >
                  <Ionicons name="images-outline" size={16} color={colors.ink} />
                  {!narrow ? <Text kind="tight" style={styles.captureLinkText}>캡처로 담기</Text> : null}
                </PressableScale>
              ) : null}
              <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="닫기" onPress={close} style={styles.close}>
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </PressableScale>
            </View>

            {/* 하단 '담기' 탭에서도 '링크로 담기 ↔ 직접 검색'을 오갈 수 있게 항상 탭을 보여 준다(A-3). */}
            {api ? (
              <SegmentedControl
                options={ADD_PLACE_TABS}
                value={tab}
                onChange={(next) => {
                  setTab(next);
                  setNotice(null);
                  // 탭을 옮겨도 뒤에서 시트가 닫히지 않게, 링크 입력은 그대로 둔다.
                }}
                accessibilityLabel="담는 방법"
              />
            ) : null}

            {searchTab && api ? (
              <PlaceSearchPanel
                key={initialSearchQuery ?? ''}
                initialQuery={initialSearchQuery ?? ''}
                api={api}
                onCommitted={(place) => onPlaceSaved?.(place)}
                onClose={close}
              />
            ) : (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.labelRow}>
                <Text kind="tight" style={styles.label}>링크</Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="클립보드의 링크 붙여넣기"
                  onPress={() => void pasteUrl()}
                  disabled={pasteBusy}
                  intensity="chip"
                  style={styles.pasteLink}
                >
                  <Ionicons name="clipboard-outline" size={16} color={colors.accent} />
                  <Text kind="tight" style={styles.pasteLinkText}>붙여넣기</Text>
                </PressableScale>
              </View>
              <TextInput
                value={url}
                onChangeText={(value) => {
                  // 디바운스 전에 닫아도 남도록 즉시 초안에도 반영한다.
                  draft.current = { ...draft.current, url: value };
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
                <FadeView
                  style={[styles.checkRow, check.status === 'error' ? styles.checkError : styles.checkInfo]}
                  replayKey={check.message ?? check.status}
                >
                  <Ionicons
                    name={check.status === 'error' ? 'alert-circle' : 'information-circle'}
                    size={16}
                    color={check.status === 'error' ? colors.danger : colors.inkSoft}
                  />
                  <View style={styles.checkText}>
                    <Text style={[styles.checkMessage, check.status === 'error' ? styles.checkMessageError : null]}>
                      {check.message}
                    </Text>
                    {check.solution ? <Text kind="tight" style={styles.checkSolution}>{check.solution}</Text> : null}
                  </View>
                </FadeView>
              ) : null}

              {captionOpen ? (
                <FadeView style={styles.captionBlock} rise={4}>
                  <View style={styles.labelRow}>
                    <Text kind="tight" style={styles.label}>캡션 (선택)</Text>
                    <View style={styles.labelActions}>
                      <PressableScale
                        accessibilityRole="button"
                        accessibilityLabel="클립보드의 캡션 붙여넣기"
                        onPress={() => void pasteCaption()}
                        intensity="chip"
                        style={styles.pasteLink}
                      >
                        <Text kind="tight" style={styles.pasteLinkText}>붙여넣기</Text>
                      </PressableScale>
                      <PressableScale
                        accessibilityRole="button"
                        accessibilityLabel="캡션 칸 접기"
                        onPress={() => setCaptionOpen(false)}
                        intensity="chip"
                        style={styles.pasteLink}
                      >
                        <Text kind="tight" style={styles.pasteLinkText}>접기</Text>
                      </PressableScale>
                    </View>
                  </View>
                  <TextInput
                    value={text}
                    onChangeText={(value) => {
                      draft.current = { ...draft.current, text: value };
                      setText(value);
                      setNotice(null);
                    }}
                    placeholder={CAPTION_EXAMPLE}
                    placeholderTextColor={colors.inkFaint}
                    multiline
                    style={[styles.input, styles.inputMultiline]}
                    accessibilityLabel="캡션 입력"
                  />
                </FadeView>
              ) : (
                <PressableScale accessibilityRole="button" onPress={() => setCaptionOpen(true)} style={styles.captionToggle}>
                  <Ionicons name="add" size={16} color={colors.accent} />
                  <Text kind="tight" style={styles.captionToggleText}>캡션도 넣기</Text>
                </PressableScale>
              )}

              {notice ? (
                <FadeView style={styles.noticeRow} rise={4} replayKey={`${notice}:${noticeNonce}`}>
                  <Ionicons name="information-circle" size={16} color={colors.accent} />
                  <Text kind="tight" style={styles.notice} accessibilityLiveRegion="polite">
                    {notice}
                  </Text>
                </FadeView>
              ) : null}
            </ScrollView>
            )}

            {searchTab ? null : (
            <View style={styles.footer}>
              <Text kind="tight" style={styles.sourceLine}>{sources} 지원</Text>
              <Button
                label={primaryLabel}
                onPress={hasInput ? submit : () => void pasteAndDraft()}
                disabled={check.status === 'error'}
                loading={pasteBusy}
                // 빈 링크일 때는 '장소 찾기'가 아니라 클립보드에서 붙여넣는 지름길 — 꿀빛 보조 버튼으로 구분한다.
                variant={hasInput ? 'primary' : 'honey'}
                icon="clipboard-outline"
                fullWidth
              />
            </View>
            )}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.overlay },
  kav: { justifyContent: 'flex-end', width: '100%', alignSelf: 'center', maxWidth: layout.contentMaxWidth, maxHeight: '88%' },
  kavShort: { maxHeight: '95%' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: spacing.md,
    gap: spacing.md,
    maxHeight: '100%',
    ...shadow.md,
  },
  grabber: { width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong, alignSelf: 'center' },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { flex: 1, ...typography.title, color: colors.ink },
  close: {
    width: 44,
    height: 44,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  body: { gap: spacing.md, paddingBottom: spacing.sm },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 },
  labelActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  label: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.bold },
  pasteLink: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 2 },
  pasteLinkText: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.bold },
  input: {
    borderRadius: radius.control, borderCurve: 'continuous',
    paddingHorizontal: spacing.lg,
    minHeight: 48,
    paddingVertical: 8,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surfaceMuted,
  },
  inputError: { borderWidth: 1, borderColor: colors.danger },
  inputMultiline: { minHeight: 76, textAlignVertical: 'top' },
  checkRow: { flexDirection: 'row', gap: 8, padding: spacing.sm, borderRadius: radius.chip, borderCurve: 'continuous', alignItems: 'flex-start' },
  checkError: { backgroundColor: colors.dangerSoft },
  checkInfo: { backgroundColor: colors.surfaceMuted },
  checkText: { flex: 1, gap: 2 },
  checkMessage: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
  checkMessageError: { color: colors.danger },
  checkSolution: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  captionBlock: { gap: spacing.sm },
  captionToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingVertical: 8,
  },
  captionToggleText: { ...typography.small, color: colors.accent, fontFamily: fontFamily.bold },
  hint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  captureLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  captureLinkText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.medium },
  noticeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  notice: { ...typography.small, color: colors.accent, flex: 1 },
  footer: { gap: spacing.sm },
  sourceLine: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, textAlign: 'center' },
});
