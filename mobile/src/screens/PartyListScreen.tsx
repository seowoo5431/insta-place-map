import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { toUserMessage, type ApiClient } from '../api/client';
import type { PartySummary } from '../api/types';
import { AppImage } from '../components/AppImage';
import { AppText as Text } from '../components/AppText';
import { Button } from '../components/Button';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { PressableScale } from '../components/PressableScale';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import { writeClipboard } from '../utils/clipboard';
import { loadClipboardWriter } from '../services/clipboardNative';
import { radius, shadow, spacing, touchSize, typography } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { PHOTO_LIST_WIDTH, photoUri } from '../utils/photos';
import { normalizePartyCodeInput, partyCountsLabel, partyInviteText } from '../utils/partySimple';

export interface PartyListScreenProps {
  api: ApiClient;
  onClose: () => void;
  /** 파티 방을 연다(코드). */
  onOpenRoom: (code: string) => void;
  /** 한 줄 안내(스낵바). */
  onNotice: (message: string, tone?: 'info' | 'success' | 'error') => void;
  /** 파티를 나가거나 지우면 목록을 다시 읽는 신호. */
  refreshKey?: number;
}

type Composer = 'create' | 'join' | null;

/**
 * 파티 목록(2026-12-14).
 *
 * 한 화면에서 끝난다. 내가 속한 파티 카드 → 누르면 방. 새 파티는 **이름 한 칸**만 넣으면
 * 바로 만들어지고 초대 링크가 클립보드에 복사된다. 코드로 참여도 같은 화면의 한 칸이다.
 */
export function PartyListScreen({ api, onClose, onOpenRoom, onNotice, refreshKey = 0 }: PartyListScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();

  const [parties, setParties] = useState<PartySummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [composer, setComposer] = useState<Composer>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<Composer>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useAndroidBack(() => {
    if (composer) {
      setComposer(null);
      return true;
    }
    onClose();
    return true;
  });

  useEffect(() => {
    let active = true;
    setError(null);
    void api
      .listParties()
      .then((response) => {
        if (active) setParties(response.items);
      })
      .catch((failure: unknown) => {
        if (active) setError(toUserMessage(failure));
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [api, retry, refreshKey]);

  /** 새 파티: 이름 한 칸이면 끝. 만든 뒤 초대 링크를 복사해 방으로 들어간다. */
  const createParty = useCallback(async () => {
    const title = name.trim();
    if (busy) return;
    setBusy('create');
    setFormError(null);
    hapticLight('tap');
    try {
      const created = await api.createParty({ title: title || null });
      setParties((current) => [created, ...(current ?? [])]);
      const copied = await writeClipboard(loadClipboardWriter, partyInviteText(created));
      onNotice(copied ? '파티를 만들었어요. 초대 링크를 복사했어요' : '파티를 만들었어요', 'success');
      setName('');
      setComposer(null);
      onOpenRoom(created.invite_code);
    } catch (failure) {
      setFormError(toUserMessage(failure));
    } finally {
      setBusy(null);
    }
  }, [api, busy, name, onNotice, onOpenRoom]);

  /** 코드·링크로 참여: 붙여넣은 링크에서 코드만 뽑아 쓴다. */
  const joinParty = useCallback(async () => {
    const normalized = normalizePartyCodeInput(code);
    if (busy) return;
    if (!normalized) {
      setFormError('초대 코드 6자리나 초대 링크를 붙여넣어 주세요.');
      return;
    }
    setBusy('join');
    setFormError(null);
    hapticLight('tap');
    try {
      const joined = await api.joinParty(normalized);
      onNotice(joined.message || '파티에 참여했어요', 'success');
      setCode('');
      setComposer(null);
      onOpenRoom(normalized);
    } catch (failure) {
      setFormError(toUserMessage(failure));
    } finally {
      setBusy(null);
    }
  }, [api, busy, code, onNotice, onOpenRoom]);

  const rows = parties ?? [];
  const hint = rows.length === 0 && !loading ? null : '초대 링크 하나로 같이 고르고, 그대로 동선까지';

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale accessibilityRole="button" accessibilityLabel="파티 닫기" onPress={onClose} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" kind="display" style={styles.title}>파티</Text>
          {hint ? <Text style={styles.hint} numberOfLines={1}>{hint}</Text> : null}
        </View>
        {parties ? <Text kind="tight" style={styles.count}>{rows.length}</Text> : null}
      </View>

      {composer ? (
        <View style={styles.composer}>
          <View style={styles.composerHead}>
            <Text style={styles.composerTitle}>
              {composer === 'create' ? '새 파티' : '코드로 참여'}
            </Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="입력 닫기"
              onPress={() => { hapticLight('select'); setComposer(null); setFormError(null); }}
              style={styles.composerClose}
            >
              <Ionicons name="close" size={18} color={colors.inkSoft} />
            </PressableScale>
          </View>
          <View style={styles.inputRow}>
            <TextInput
              value={composer === 'create' ? name : code}
              onChangeText={(value) => {
                if (composer === 'create') setName(value);
                else setCode(value);
                setFormError(null);
              }}
              placeholder={composer === 'create' ? '모임 이름 (예: 금요일 저녁)' : '초대 코드 또는 링크'}
              placeholderTextColor={colors.inkFaint}
              style={styles.input}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={composer === 'create' ? 40 : 120}
              returnKeyType="done"
              onSubmitEditing={() => void (composer === 'create' ? createParty() : joinParty())}
            />
            <Button
              label={composer === 'create' ? '만들기' : '참여'}
              size="sm"
              loading={busy === composer}
              disabled={busy !== null || (composer === 'create' ? name.trim().length === 0 : code.trim().length === 0)}
              onPress={() => void (composer === 'create' ? createParty() : joinParty())}
            />
          </View>
          {formError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{formError}</Text> : null}
        </View>
      ) : null}

      {loading ? (
        <ListLoading rows={3} />
      ) : error && !parties ? (
        <View style={styles.state}>
          <ErrorNotice message={error} onRetry={() => setRetry((value) => value + 1)} centered />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xl }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                setRetry((value) => value + 1);
              }}
            />
          }
        >
          {rows.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>아직 파티가 없어요</Text>
              <Text style={styles.emptyBody}>
                이름을 정해 새 파티를 만들고 초대 링크를 보내면,{'\n'}친구가 담은 맛집이 여기 한 줄로 모여요.
              </Text>
            </View>
          ) : null}
          {rows.map((party) => {
            const photo = party.cover_photo;
            return (
              <PressableScale
                key={party.id}
                accessibilityRole="button"
                accessibilityLabel={`${party.title} 열기, ${partyCountsLabel(party.member_count, party.place_count)}`}
                onPress={() => {
                  hapticLight('tap');
                  onOpenRoom(party.invite_code);
                }}
                style={styles.card}
              >
                {photo ? (
                  <AppImage
                    uri={photoUri(api.baseUrl, photo, { width: PHOTO_LIST_WIDTH })}
                    style={styles.cover}
                    accessibilityLabel={`${party.title} 사진`}
                  />
                ) : (
                  <View style={[styles.cover, styles.coverIcon]}>
                    <Ionicons name="people" size={22} color={colors.accentIcon} />
                  </View>
                )}
                <View style={styles.cardText}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{party.title}</Text>
                  <Text style={styles.cardMeta} numberOfLines={1}>
                    {partyCountsLabel(party.member_count, party.place_count)}
                    {party.top_place ? ` · 1등 ${party.top_place.name}` : ''}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
              </PressableScale>
            );
          })}
        </ScrollView>
      )}

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <View style={styles.footerSlot}>
          <Button
            label="새 파티"
            icon="add"
            onPress={() => {
              hapticLight('select');
              setComposer('create');
              setFormError(null);
            }}
            fullWidth
          />
        </View>
        <View style={styles.footerSlot}>
          <Button
            label="코드로 참여"
            icon="key-outline"
            variant="secondary"
            onPress={() => {
              hapticLight('select');
              setComposer('join');
              setFormError(null);
            }}
            fullWidth
          />
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  back: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 1 },
  title: { ...typography.title, color: colors.ink },
  hint: { ...typography.micro, fontWeight: '400', color: colors.inkFaint },
  count: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    minWidth: 22,
    paddingHorizontal: 7,
    paddingVertical: 3,
    textAlign: 'center',
    overflow: 'hidden',
  },
  composer: {
    marginHorizontal: spacing.screen,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
    gap: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    ...shadow.card,
  },
  composerHead: { minHeight: touchSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  composerTitle: { flex: 1, ...typography.subtitle, color: colors.ink },
  composerClose: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: {
    flex: 1,
    minHeight: touchSize,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    ...typography.body,
    color: colors.ink,
  },
  error: { ...typography.small, color: colors.danger },
  state: { flex: 1, justifyContent: 'center', padding: spacing.screen },
  content: { paddingHorizontal: spacing.screen, paddingTop: spacing.xs, gap: spacing.md },
  empty: { paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.sm },
  emptyTitle: { ...typography.subtitle, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 20 },
  card: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.sm,
    paddingRight: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  cover: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  coverIcon: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.peanutSoft },
  cardText: { flex: 1, gap: 3 },
  cardTitle: { ...typography.subtitle, color: colors.ink },
  cardMeta: { ...typography.small, fontSize: 12, lineHeight: 17, fontWeight: '400', color: colors.inkFaint },
  footer: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  footerSlot: { flex: 1 },
});
