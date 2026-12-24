import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { ApiError, toUserMessage, type ApiClient } from '../api/client';
import type { SharedFolder } from '../api/types';
import { AppImage } from '../components/AppImage';
import { Button } from '../components/Button';
import { categoryIcon } from '../components/PlaceCard';
import { ErrorNotice } from '../components/ErrorNotice';
import { BlockLoading } from '../components/LoadingBlock';
import { PlaceMap } from '../components/PlaceMap';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PHOTO_LIST_WIDTH, photoUri } from '../utils/photos';

interface Props {
  api: ApiClient;
  code: string;
  onClose: () => void;
  onImported: () => void;
}

export function SharedFolderScreen({ api, code, onClose, onImported }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [folder, setFolder] = useState<SharedFolder | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [retry, setRetry] = useState(0);
  // 당겨서 새로고침(#12): 친구가 담은 곳을 다시 받는다.
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const pending = useRef(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinMessage, setJoinMessage] = useState<string | null>(null);
  useAndroidBack(onClose);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadingError(null);
    setMissing(false);
    void api.getSharedFolder(code).then((data) => {
      if (active) setFolder(data);
    }).catch((err: unknown) => {
      if (!active) return;
      if (err instanceof ApiError && err.status === 404) setMissing(true);
      else setLoadingError(toUserMessage(err));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [api, code, retry]);

  // 당겨서 새로고침 인디케이터는 불러오기가 끝나면 내린다.
  useEffect(() => {
    if (!loading) setRefreshing(false);
  }, [loading]);

  // 공개 응답에는 원본 장소 ID가 없다. 화면 안에서만 목록 순서로 핀을 구분한다.
  const items = useMemo(() => folder?.items.map((item, index) => ({ ...item, id: String(index) })) ?? [], [folder]);
  const hasPins = items.some((item) => item.lat !== null && item.lng !== null);

  /** 같은 폴더를 함께 담는다(공동 편집). 참여하면 내 폴더 목록에도 나온다. */
  async function joinFolder() {
    if (joining) return;
    setJoining(true);
    setImportError(null);
    try {
      const joined = await api.joinSharedFolder(code);
      setFolder((current) => current && {
        ...current, joined: true, role: joined.role, can_edit: true,
        member_count: joined.member_count ?? current.member_count,
      });
      setJoinMessage('함께 담을 수 있어요. 폴더에서 장소를 더하거나 빼면 서로에게 보여요.');
      hapticLight('success');
      onImported();
    } catch (err) {
      setImportError(toUserMessage(err));
    } finally {
      setJoining(false);
    }
  }

  async function importPlaces() {
    if (pending.current || result) return;
    pending.current = true;
    setImporting(true);
    setImportError(null);
    try {
      const response = await api.importSharedFolder(code);
      setFolder((current) => current && { ...current, items: current.items.map((item) => ({ ...item, already_saved: true })) });
      setResult(response.message);
      hapticLight('success');
      onImported();
    } catch (err) {
      setImportError(toUserMessage(err));
    } finally {
      pending.current = false;
      setImporting(false);
    }
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale accessibilityRole="button" accessibilityLabel="뒤로" style={styles.back} onPress={onClose}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <Text style={styles.title} numberOfLines={2}>{folder ? folder.title : '공유 폴더'}</Text>
        {folder ? <Text style={styles.body}>{folder.place_count}곳</Text> : null}
      </View>

      {loading ? (
        <BlockLoading label="공유 폴더를 불러오는 중이에요" />
      ) : missing ? (
        <View style={styles.state}>
          <Text style={styles.heading}>공유 폴더를 찾을 수 없어요</Text>
          <Text style={styles.body}>코드를 다시 확인해 주세요</Text>
        </View>
      ) : loadingError ? (
        <View style={styles.state}>
          <ErrorNotice message={loadingError} onRetry={() => setRetry((value) => value + 1)} />
        </View>
      ) : folder ? (
        <>
          {hasPins ? (
            <View style={styles.map}>
              <PlaceMap places={items} selectedId={selectedId} onSelect={(item) => setSelectedId(item.id)}
                onPressBackground={() => setSelectedId(null)} controlsBottom={12} photoBaseUrl={api.baseUrl} />
            </View>
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  setRefreshing(true);
                  setRetry((value) => value + 1);
                }}
              />
            }>
            {items.length === 0 ? <Text style={styles.body}>폴더에 담긴 장소가 없어요.</Text> : null}
            {items.map((item) => {
              const photo = item.photos[0];
              const selected = item.id === selectedId;
              return (
                <PressableScale key={item.id} accessibilityRole="button" accessibilityState={{ selected }}
                  style={[styles.card, selected && styles.cardSelected]}
                  onPress={() => setSelectedId(selected ? null : item.id)}>
                  <View style={styles.cardHead}>
                    {photo ? (
                      <AppImage uri={photoUri(api.baseUrl, photo, { width: PHOTO_LIST_WIDTH })} style={styles.photo}
                        accessibilityLabel={`${item.name} 사진`} />
                    ) : <Ionicons name={categoryIcon(item.category)} size={24} color={colors.inkSoft} />}
                    <View style={styles.cardTitle}>
                      <Text style={styles.heading}>{item.name}</Text>
                      <Text style={styles.body}>{[item.category, item.address ?? item.region].filter(Boolean).join(' · ')}</Text>
                    </View>
                    {item.already_saved ? <Text style={styles.saved}>이미 담김</Text> : null}
                  </View>
                  {item.ai_summary?.headline || item.summary ? (
                    <Text style={styles.body}>{item.ai_summary?.headline ?? item.summary}</Text>
                  ) : null}
                  {item.menu.length ? <Text style={styles.body}>{item.menu.slice(0, 2).map((menu) => menu.name).join(' · ')}</Text> : null}
                </PressableScale>
              );
            })}
          </ScrollView>
          <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
            {importError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{importError}</Text> : null}
            {joinMessage ? <Text accessibilityLiveRegion="polite" style={styles.saved}>{joinMessage}</Text> : null}
            {!folder.can_edit ? (
              <Button label="친구·연인과 같이 담기" icon="people-outline" variant="secondary"
                loading={joining} onPress={() => void joinFolder()} fullWidth />
            ) : null}
            {result ? (
              <Text accessibilityLiveRegion="polite" style={styles.saved}>{result}</Text>
            ) : (
              <Button label={`이 폴더 ${folder.place_count}곳 내 지도에 담기`}
                disabled={!folder.place_count} loading={importing} onPress={() => void importPlaces()} fullWidth />
            )}
          </View>
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
  back: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  heading: { ...typography.heading, color: colors.ink },
  body: { ...typography.small, color: colors.inkSoft },
  error: { ...typography.small, color: colors.danger },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.screen },
  map: { height: 220, margin: spacing.md, borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
  content: { padding: spacing.screen, gap: spacing.md },
  card: { minHeight: 44, backgroundColor: colors.card, borderRadius: radius.card, borderCurve: 'continuous', padding: spacing.md, gap: spacing.sm },
  cardSelected: { backgroundColor: colors.peanutSoft },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { flex: 1, gap: spacing.xs },
  photo: { width: 44, height: 44, borderRadius: radius.control, borderCurve: 'continuous' },
  footer: { padding: spacing.screen, gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.surfaceMuted },
  saved: { ...typography.small, color: colors.accent, fontFamily: fontFamily.bold },
});
