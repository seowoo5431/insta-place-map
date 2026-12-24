import { memo, useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ActivityIndicator, FlatList, Keyboard, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { PeanutMark } from '../components/PeanutMark';

import { toUserMessage, type ApiClient } from '../api/client';
import { textWithShareRef } from '../utils/shareRef';
import type { FolderColor, MapFolder, MapFolderItem, Place } from '../api/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { ErrorNotice } from '../components/ErrorNotice';
import { FolderBoard } from '../components/FolderBoard';
import { PlaceCard } from '../components/PlaceCard';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { loadClipboardWriter } from '../services/clipboardNative';
import { FOLDER_COLOR_LABELS, FOLDER_COLOR_ORDER, FOLDER_COLOR_VALUES, folderColorValue, radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { writeClipboard } from '../utils/clipboard';
import { confirmAction } from '../utils/confirmAction';
import { buildFolderDeepLink, parseFolderDeepLink } from '../utils/deepLink';

interface Props {
  api: ApiClient;
  onClose: () => void;
  onSelectPlace: (place: Place) => void;
  onOpenSharedFolder: (code: string) => void;
  /** 폴더 장소들로 동선 화면을 연다(2026-12-15). */
  onOpenRoute: (places: Place[], title: string) => void;
  onChanged: () => void;
  /**
   * 열자마자 '새 폴더' 만들기 폼을 띄운다(2026-12-18 AI 테스터 소라).
   *
   * 폴더 탭의 `첫 폴더 만들기` 가 빈 `내 폴더` 화면을 한 번 더 거친 뒤에야 폼을 열어,
   * "만들기 버튼을 두 번 눌러야 한다"는 지적을 받았다. 이제 그 버튼은 폼을 바로 연다.
   */
  startCreating?: boolean;
}

interface FolderEditor {
  id: string | null;
  title: string;
  emoji: string | null;
  color: FolderColor | null;
}

/** 새 폴더의 기본 대표 색 — 팔레트의 첫 색(땅콩). */
const DEFAULT_FOLDER_COLOR: FolderColor = FOLDER_COLOR_ORDER[0] ?? 'peanut';

function blankEditor(): FolderEditor {
  // 2026-12-18 AI 테스터(소라): 새 폴더·이름 수정 화면에서 아무 색도 선택되지 않아 보였다.
  // 팔레트 첫 색을 미리 골라 두어 '지금 이 색으로 만든다'가 눈에 보이게 한다.
  return { id: null, title: '', emoji: null, color: DEFAULT_FOLDER_COLOR };
}

/**
 * 내 폴더 — 핀터레스트형 2열 포토 보드(2026-12-05 서우 님 선택 2번).
 *
 * 목록은 폴더마다 담긴 장소 사진을 콜라주한 카드로 보여 주고, 카드를 누르면 아래에서
 * 그 폴더의 장소와 공유·수정·삭제가 한 장에 모인 시트가 올라온다(예전에는 카드가
 * 그 자리에서 펼쳐졌는데, 두 열 보드에서는 펼침이 흐름을 끊어 시트로 옮겼다).
 */
export function FoldersScreen({ api, onClose, onSelectPlace, onOpenSharedFolder, onOpenRoute, onChanged, startCreating = false }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [folders, setFolders] = useState<MapFolder<MapFolderItem>[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MapFolder | null>(null);
  const [loading, setLoading] = useState(true);
  // 당겨서 새로고침(#12).
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<FolderEditor | null>(() => (startCreating ? blankEditor() : null));
  const [editorError, setEditorError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setFolders((await api.listFolders()).items);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!expandedId) return;
    let active = true;
    setDetail(null);
    void api.getFolder(expandedId).then((folder) => {
      if (active) setDetail(folder);
    }).catch((err: unknown) => {
      if (active) {
        setExpandedId(null);
        setError(toUserMessage(err));
      }
    });
    return () => { active = false; };
  }, [api, expandedId]);

  const close = () => {
    if (editor) {
      if (!pending.current) setEditor(null);
    } else if (expandedId) {
      if (!pending.current) setExpandedId(null);
    } else if (!pending.current) {
      onClose();
    }
  };
  useAndroidBack(close);

  function openEditor(folder?: MapFolder<MapFolderItem>) {
    setEditorError(null);
    setEditor(folder
      ? { id: folder.id, title: folder.title, emoji: folder.emoji ?? null, color: folder.color ?? null }
      : blankEditor());
  }

  function replaceFolder(folder: MapFolder) {
    const preview = { ...folder, items: folder.items.slice(0, 3) };
    setFolders((items) => items.some((item) => item.id === folder.id)
      ? items.map((item) => item.id === folder.id ? preview : item)
      : [preview, ...items]);
    if (expandedId === folder.id) setDetail(folder);
    onChanged();
  }

  async function perform(action: () => Promise<void>, editing = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    setEditorError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      (editing ? setEditorError : setError)(toUserMessage(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function save() {
    if (!editor?.title.trim()) return;
    const body = { title: editor.title.trim(), emoji: editor.emoji, color: editor.color };
    const renaming = Boolean(editor.id);
    void perform(async () => {
      replaceFolder(editor.id ? await api.updateFolder(editor.id, body) : await api.createFolder(body));
      hapticLight('success');
      setEditor(null);
      // 2026-12-18 AI 테스터(소라): 이름을 저장해도 아래 폴더 시트(공유·수정·삭제)가 그대로 열려 있어
      // 탭 바를 덮고 지도 탭이 눌리지 않았다. 수정 저장이 끝나면 시트도 함께 닫는다.
      if (renaming) setExpandedId(null);
    }, true);
  }

  function requestDelete(folder: MapFolder<MapFolderItem>) {
    confirmAction({
      title: '폴더를 삭제할까요?',
      message: `'${folder.title}' 폴더와 공유 링크가 삭제돼요. 내 지도에 담은 장소는 그대로 남아요. 되돌릴 수 없어요.`,
      confirmLabel: '삭제',
      onConfirm: () => void perform(async () => {
        await api.deleteFolder(folder.id);
        setFolders((items) => items.filter((item) => item.id !== folder.id));
        if (expandedId === folder.id) setExpandedId(null);
        onChanged();
      }),
    });
  }

  function share(folder: MapFolder<MapFolderItem>) {
    void perform(async () => {
      const result = await api.shareFolder(folder.id);
      setFolders((items) => items.map((item) => item.id === folder.id
        ? { ...item, share_code: result.share_code, share_url: result.share_url_ref || result.share_url, share_url_ref: result.share_url_ref || null, deep_link: result.deep_link }
        : item));
      const message = textWithShareRef(result.join_text ?? result.share_text, result);
      const copied = await writeClipboard(loadClipboardWriter, message);
      hapticLight('success');
      if (copied) setNotice('공유 링크를 복사했어요. 받은 친구는 같은 폴더에 함께 담을 수 있어요.');
      await Share.share({ message });
    });
  }

  function openByCode() {
    const input = code.trim();
    // 공유 링크(pinmap://f/…, https://…/f/…)를 통째로 붙여넣어도 열린다.
    const parsed = parseFolderDeepLink(input) ?? parseFolderDeepLink(buildFolderDeepLink(input));
    if (!parsed) {
      setCodeError('공유 코드 8자 또는 받은 링크를 넣어 주세요.');
      return;
    }
    Keyboard.dismiss();
    onOpenSharedFolder(parsed.code);
  }

  const memberFolder = expandedId ? folders.find((folder) => folder.id === expandedId) ?? null : null;
  const places = detail?.id === expandedId ? detail.items : null;

  // 2026-12-23 성능: 폴더 상세의 장소 목록도 FlatList 로 그린다(장소가 많아도 보이는 줄만 만든다).
  // 행에 넘기는 삭제 핸들러는 ref 로 최신 perform 을 읽어 고정한다(행 memo 유지).
  const removeFromFolder = useRef<(placeId: string) => void>(() => undefined);
  removeFromFolder.current = (placeId: string) => {
    void perform(async () => {
      replaceFolder(await api.removeFolderPlace(String(expandedId), placeId));
    });
  };
  const handleRemovePlace = useCallback((placeId: string) => removeFromFolder.current(placeId), []);
  const renderFolderPlace = useCallback(({ item: place }: { item: Place }) => (
    <FolderPlaceRow place={place} baseUrl={api.baseUrl} busy={busy} onSelectPlace={onSelectPlace} onRemove={handleRemovePlace} />
  ), [api.baseUrl, busy, handleRemovePlace, onSelectPlace]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale accessibilityRole="button" accessibilityLabel="뒤로" style={styles.back} onPress={close}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={styles.title}>내 폴더</Text>
          {/* 2026-12-17 AI 테스터(현식·지은): 쏙핀에서 온 내부 이름 `SSOK 목록`이 그대로 남아 있었고,
              여기 숫자(폴더에 담긴 곳)가 폴더 탭의 `전체 N곳`과 달라(0개 vs 1개) 모순처럼 읽혔다.
              부제는 우리 말로 바꾸고, 숫자는 '폴더에 담긴 곳'으로 밝혀 뜻을 맞춘다. */}
          <Text style={styles.headerSub}>
            {folders.length
              ? `폴더 ${folders.length} · ${folders.reduce((sum, folder) => sum + (folder.place_count ?? 0), 0)}곳`
              : '아직 만든 폴더가 없어요'}
          </Text>
        </View>
        <Button label="새 폴더" icon="add" variant="secondary" size="sm" disabled={busy} onPress={() => openEditor()} />
      </View>

      <ScrollView keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              try {
                await load();
              } finally {
                setRefreshing(false);
              }
            }}
          />
        }>
        {loading ? <ActivityIndicator color={colors.accent} accessibilityLabel="폴더 불러오는 중" /> : null}
        {error ? <ErrorNotice message={error} onRetry={() => void load()} /> : null}
        {notice ? <Text accessibilityLiveRegion="polite" style={styles.body}>{notice}</Text> : null}
        {!loading && !error && folders.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.heading}>아직 폴더가 없어요</Text>
            <Button label="+ 새 폴더" onPress={() => openEditor()} />
          </View>
        ) : null}

        {folders.length ? (
          <FolderBoard
            label="내 폴더 보드"
            items={folders.map((folder) => ({
              id: folder.id,
              title: folder.title,
              emoji: folder.emoji,
              color: folder.color ?? null,
              place_count: folder.place_count,
              role: folder.role ?? null,
              items: folder.items,
              photos: folder.preview_photos ?? null,
            }))}
            baseUrl={api.baseUrl}
            onPress={(card) => {
              hapticLight('select');
              setExpandedId(card.id);
            }}
            onShare={(card) => {
              const target = folders.find((folder) => folder.id === card.id);
              if (target) share(target);
            }}
          />
        ) : null}

        <View style={styles.card}>
          <Field label="공유 코드로 열기" value={code} onChangeText={(value) => {
            setCode(value);
            setCodeError(null);
          }} maxLength={120} autoCapitalize="none" placeholder="공유 코드 8자 또는 링크" error={codeError} />
          <Button label="열기" onPress={openByCode} disabled={busy || !code.trim()} />
        </View>
      </ScrollView>

      {expandedId ? (
        <View style={styles.overlay}>
          <PressableScale scaleTo={1} haptic={false} accessibilityRole="button" accessibilityLabel="폴더 닫기"
            onPress={close} containerStyle={styles.backdrop} />
          <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <View style={styles.detailGripArea} importantForAccessibility="no">
              <View style={styles.detailGrip} />
            </View>
            <View style={styles.detailHead}>
              <PeanutMark />
              <Text style={styles.heading} numberOfLines={1}>
                {memberFolder?.title ?? '폴더'}
              </Text>
              {memberFolder?.role === 'editor' ? <Text style={styles.memberBadge}>함께</Text> : null}
              <Text style={styles.body}>{memberFolder?.place_count ?? 0}곳</Text>
              <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={close} disabled={busy} style={styles.back}>
                <Ionicons name="close" size={24} color={colors.ink} />
              </PressableScale>
            </View>

            {error ? <Text accessibilityLiveRegion="polite" style={[styles.error, styles.detailMessage]}>{error}</Text> : null}
            {notice ? <Text accessibilityLiveRegion="polite" style={[styles.body, styles.detailMessage]}>{notice}</Text> : null}

            {memberFolder ? (
              // 2026-12-21 서우 님 "폴더 삭제 조화": 시트 머리·목록과 같은 좌우 여백에 작은 알약으로 맞추고,
              // 삭제도 형제 버튼과 같은 높이·모서리의 연한 빨강(dangerSoft) 배경 + 빨강 글씨로 낮춰 나란히 둔다.
              <View style={[styles.actions, styles.detailActions]}>
                {places && places.length >= 2 ? (
                  <Button label="동선" icon="navigate-circle-outline" variant="secondary" size="sm" disabled={busy}
                    onPress={() => onOpenRoute(places, memberFolder.title)} />
                ) : null}
                {memberFolder.is_owner !== false && memberFolder.role !== 'editor' ? (
                  <Button label="공유" variant="secondary" size="sm" disabled={busy} onPress={() => share(memberFolder)} />
                ) : null}
                <Button label="수정" variant="secondary" size="sm" disabled={busy} onPress={() => openEditor(memberFolder)} />
                {memberFolder.is_owner === false || memberFolder.role === 'editor' ? (
                  // 공유를 꺼 share_code 가 없어도 폴더 id 로 나갈 수 있다(2차 점검 F8).
                  <Button label="나가기" variant="ghost" size="sm" disabled={busy} onPress={() => void perform(async () => {
                    await api.leaveFolder(memberFolder.id);
                    setFolders((items) => items.filter((item) => item.id !== memberFolder.id));
                    setExpandedId(null);
                    onChanged();
                  })} />
                ) : (
                  <Button label="삭제" variant="danger" size="sm" disabled={busy} onPress={() => requestDelete(memberFolder)} />
                )}
                {memberFolder.share_code && memberFolder.is_owner !== false && memberFolder.role !== 'editor' ? (
                  <Button label="공유 끄기" variant="ghost" size="sm" disabled={busy} onPress={() => void perform(async () => {
                    replaceFolder(await api.unshareFolder(memberFolder.id));
                  })} />
                ) : null}
              </View>
            ) : null}

            <FlatList
              style={styles.detailList}
              contentContainerStyle={styles.detailListContent}
              keyboardShouldPersistTaps="handled"
              data={places ?? EMPTY_FOLDER_PLACES}
              keyExtractor={folderPlaceKey}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
              removeClippedSubviews={Platform.OS === 'android'}
              renderItem={renderFolderPlace}
              ListEmptyComponent={places ? <Text style={styles.body}>담긴 장소가 없어요</Text> : <ActivityIndicator color={colors.accent} accessibilityLabel="장소 불러오는 중" />}
            />
          </View>
        </View>
      ) : null}

      {editor ? (
        <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <PressableScale scaleTo={1} haptic={false} accessibilityRole="button" accessibilityLabel="편집 닫기" onPress={close} containerStyle={styles.backdrop} />
          <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={styles.editor}>
              <View style={styles.editorHeader}>
                <Text style={styles.heading}>{editor.id ? '폴더 이름 수정' : '새 폴더'}</Text>
                <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={close} disabled={busy}
                  style={styles.back}>
                  <Ionicons name="close" size={24} color={colors.ink} />
                </PressableScale>
              </View>
              <Field label="폴더 이름" value={editor.title} maxLength={40} editable={!busy} error={editorError}
                onChangeText={(title) => { setEditor({ ...editor, title }); setEditorError(null); }} placeholder="폴더 이름 입력" />
              <Text style={styles.body}>대표 색{editor.color ? ` · ${FOLDER_COLOR_LABELS[editor.color]}` : ''}</Text>
              <View style={styles.colorRow} accessibilityLabel="폴더 대표 색 고르기">
                {FOLDER_COLOR_ORDER.map((color) => {
                  const on = editor.color === color;
                  return (
                    <PressableScale key={color} accessibilityRole="button"
                      accessibilityLabel={FOLDER_COLOR_LABELS[color]}
                      accessibilityState={{ selected: on }}
                      onPress={() => setEditor({ ...editor, color: on ? null : color })}
                      style={[styles.colorChoice, { backgroundColor: FOLDER_COLOR_VALUES[color] }, on ? styles.colorChoiceOn : null]}>
                      {on ? <Ionicons name="checkmark" size={16} color={colors.onPrimary} /> : null}
                    </PressableScale>
                  );
                })}
              </View>
              <Button label={editor.id ? '저장' : '만들기'} onPress={save} loading={busy} disabled={!editor.title.trim()} />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      ) : null}
    </View>
  );
}

const EMPTY_FOLDER_PLACES: Place[] = [];
const folderPlaceKey = (place: Place) => place.id;

/** 폴더 상세 시트의 장소 한 줄(2026-12-23 성능 — memo). */
const FolderPlaceRow = memo(function FolderPlaceRow({ place, baseUrl, busy, onSelectPlace, onRemove }: {
  place: Place;
  baseUrl: string;
  busy: boolean;
  onSelectPlace: (place: Place) => void;
  onRemove: (placeId: string) => void;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const handlePress = useCallback(() => onSelectPlace(place), [onSelectPlace, place]);
  const handleRemove = useCallback(() => onRemove(place.id), [onRemove, place.id]);
  return (
    <View style={styles.place}>
      <PlaceCard place={place} baseUrl={baseUrl} onPress={handlePress} />
      <View style={styles.actions}>
        <Button label="빼기" variant="ghost" disabled={busy} onPress={handleRemove} />
      </View>
    </View>
  );
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
  back: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 1 },
  title: { ...typography.display, color: colors.ink },
  headerSub: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 17 },
  heading: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  body: { ...typography.small, color: colors.inkSoft },
  error: { ...typography.small, color: colors.danger },
  content: { padding: spacing.screen, gap: spacing.md },
  card: { backgroundColor: colors.card, borderRadius: radius.card, borderCurve: 'continuous', padding: spacing.md, gap: spacing.sm },
  boardHint: { ...typography.small, fontSize: 12, lineHeight: 18, color: colors.inkFaint, fontFamily: fontFamily.medium, paddingHorizontal: spacing.xs },
  memberBadge: {
    ...typography.caption, color: colors.accentDark, fontFamily: fontFamily.bold,
  },
  colorRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  colorChoice: { width: 44, height: 44, borderRadius: 22, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  colorChoiceOn: { borderWidth: 3, borderColor: colors.ink },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  // 폴더 상세 시트의 액션 줄은 머리·목록과 같은 좌우 여백(spacing.screen)에 알약 사이를 조금 더 띄운다.
  detailActions: { paddingHorizontal: spacing.screen, gap: spacing.sm, alignItems: 'center', marginTop: spacing.xs },
  // 장소 줄(PlaceCard)이 스스로 헤어라인을 그리므로 회색 상자를 두지 않는다.
  place: { overflow: 'hidden' },
  editorHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    maxHeight: '90%' },
  detailGripArea: { alignItems: 'center', justifyContent: 'center', height: 20 },
  detailGrip: { width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong },
  detailHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.screen },
  detailMessage: { paddingHorizontal: spacing.screen },
  detailList: { flexGrow: 0 },
  detailListContent: { padding: spacing.screen, paddingTop: spacing.sm, gap: spacing.sm },
  editor: { padding: spacing.screen, gap: spacing.md },
});