import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { toUserMessage, type ApiClient } from '../api/client';
import type { MapFolder, MapFolderItem, Place } from '../api/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { PlaceCard } from '../components/PlaceCard';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { loadClipboardWriter } from '../services/clipboardNative';
import { colors, radius, spacing, typography } from '../theme';
import { writeClipboard } from '../utils/clipboard';
import { confirmAction } from '../utils/confirmAction';
import { buildFolderDeepLink, parseFolderDeepLink } from '../utils/deepLink';

const EMOJIS = ['☕', '🍽️', '🍷', '🛍️', '🛏️', '🌿', '🎨', '🏖️', '🎵', '📚', '🐱', '✨'];

interface Props {
  api: ApiClient;
  onClose: () => void;
  onSelectPlace: (place: Place) => void;
  onOpenSharedFolder: (code: string) => void;
  onChanged: () => void;
}

export function FoldersScreen({ api, onClose, onSelectPlace, onOpenSharedFolder, onChanged }: Props) {
  const insets = useSafeAreaInsets();
  const [folders, setFolders] = useState<MapFolder<MapFolderItem>[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MapFolder | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ id: string | null; title: string; emoji: string | null } | null>(null);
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
    } else if (!pending.current) {
      onClose();
    }
  };
  useAndroidBack(close);

  function openEditor(folder?: MapFolder<MapFolderItem>) {
    setEditorError(null);
    setEditor({ id: folder?.id ?? null, title: folder?.title ?? '', emoji: folder?.emoji ?? null });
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
    const body = { title: editor.title.trim(), emoji: editor.emoji };
    void perform(async () => {
      replaceFolder(editor.id ? await api.updateFolder(editor.id, body) : await api.createFolder(body));
      setEditor(null);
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
        ? { ...item, share_code: result.share_code, share_url: result.share_url, deep_link: result.deep_link }
        : item));
      const copied = await writeClipboard(loadClipboardWriter, result.share_text);
      if (copied) setNotice('공유 링크를 복사했어요');
      await Share.share({ message: result.share_text });
    });
  }

  function openByCode() {
    const parsed = parseFolderDeepLink(buildFolderDeepLink(code));
    if (!parsed) {
      setCodeError('공유 코드 8자를 확인해 주세요.');
      return;
    }
    onOpenSharedFolder(parsed.code);
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="뒤로" style={styles.back} onPress={close}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.title}>내 폴더</Text>
        <Button label="+ 새 폴더" variant="secondary" disabled={busy} onPress={() => openEditor()} />
      </View>

      <ScrollView keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]}>
        {loading ? <ActivityIndicator color={colors.accent} accessibilityLabel="폴더 불러오는 중" /> : null}
        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        {notice ? <Text accessibilityLiveRegion="polite" style={styles.body}>{notice}</Text> : null}
        {error && folders.length === 0 ? <Button label="다시 불러오기" variant="secondary" onPress={() => void load()} /> : null}
        {!loading && !error && folders.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.heading}>아직 폴더가 없어요</Text>
            <Button label="+ 새 폴더" onPress={() => openEditor()} />
          </View>
        ) : null}

        {folders.map((folder) => {
          const expanded = expandedId === folder.id;
          const places = detail?.id === folder.id ? detail.items : null;
          return (
            <View key={folder.id} style={styles.card}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
                disabled={busy} style={styles.folderHead} onPress={() => setExpandedId(expanded ? null : folder.id)}>
                <Text style={styles.heading}>{folder.emoji ?? '📁'} {folder.title}</Text>
                <Text style={styles.body}>{folder.place_count}곳</Text>
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkSoft} />
              </Pressable>
              {folder.items.length ? <Text style={styles.body}>{folder.items.map((item) => item.name).join(' · ')}</Text> : null}
              <View style={styles.actions}>
                <Button label="공유" variant="secondary" disabled={busy} onPress={() => share(folder)} />
                <Button label="수정" variant="secondary" disabled={busy} onPress={() => openEditor(folder)} />
                <Button label="삭제" variant="danger" disabled={busy} onPress={() => requestDelete(folder)} />
                {folder.share_code ? (
                  <Button label="공유 끄기" variant="ghost" disabled={busy} onPress={() => void perform(async () => {
                    replaceFolder(await api.unshareFolder(folder.id));
                  })} />
                ) : null}
              </View>
              {expanded ? (
                places ? (
                  places.length ? places.map((place) => (
                    <View key={place.id} style={styles.place}>
                      <PlaceCard place={place} baseUrl={api.baseUrl} onPress={() => onSelectPlace(place)} />
                      <View style={styles.actions}>
                        <Button label="빼기" variant="ghost" disabled={busy} onPress={() => void perform(async () => {
                          replaceFolder(await api.removeFolderPlace(folder.id, place.id));
                        })} />
                      </View>
                    </View>
                  )) : <Text style={styles.body}>장소 상세에서 이 폴더에 담을 수 있어요.</Text>
                ) : <ActivityIndicator color={colors.accent} accessibilityLabel="장소 불러오는 중" />
              ) : null}
            </View>
          );
        })}

        <View style={styles.card}>
          <Field label="공유 코드로 열기" value={code} onChangeText={(value) => {
            setCode(value);
            setCodeError(null);
          }} maxLength={8} autoCapitalize="characters" placeholder="공유 코드 8자" error={codeError} />
          <Button label="열기" onPress={openByCode} disabled={busy || !code.trim()} />
        </View>
      </ScrollView>

      {editor ? (
        <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityRole="button" accessibilityLabel="편집 닫기" onPress={close} style={styles.backdrop} />
          <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={styles.editor}>
              <Text style={styles.heading}>{editor.id ? '폴더 수정' : '새 폴더'}</Text>
              <Field label="제목" value={editor.title} maxLength={40} editable={!busy}
                onChangeText={(title) => setEditor({ ...editor, title })} placeholder="성수 카페" />
              <View style={styles.actions}>
                {EMOJIS.map((emoji) => (
                  <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={emoji}
                    accessibilityState={{ selected: editor.emoji === emoji, disabled: busy }} disabled={busy}
                    style={[styles.emoji, editor.emoji === emoji && styles.emojiSelected]}
                    onPress={() => setEditor({ ...editor, emoji: editor.emoji === emoji ? null : emoji })}>
                    <Text style={styles.emojiText}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>
              {editorError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{editorError}</Text> : null}
              <View style={styles.actions}>
                <Button label="취소" variant="secondary" onPress={close} disabled={busy} />
                <Button label={editor.id ? '저장' : '만들기'} onPress={save} loading={busy} disabled={!editor.title.trim()} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
  back: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  heading: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  body: { ...typography.small, color: colors.inkSoft },
  error: { ...typography.small, color: colors.danger },
  content: { padding: spacing.screen, gap: spacing.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  folderHead: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  place: { borderRadius: radius.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  emoji: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  emojiSelected: { backgroundColor: colors.peanutSoft, borderWidth: 1, borderColor: colors.peanutDeep },
  emojiText: { fontSize: 22 },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg,
    maxHeight: '90%' },
  editor: { padding: spacing.screen, gap: spacing.md },
});
