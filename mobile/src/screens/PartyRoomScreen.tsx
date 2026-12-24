import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { ApiError, toUserMessage, type ApiClient } from '../api/client';
import type { PartyDetail, Place } from '../api/types';
import { AppImage } from '../components/AppImage';
import { AppText as Text } from '../components/AppText';
import { Button } from '../components/Button';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { PartyAddSheet } from '../components/PartyAddSheet';
import { categoryIcon } from '../components/PlaceCard';
import { PressableScale } from '../components/PressableScale';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useThemeColors } from '../hooks/useTheme';
import { hapticLight } from '../services/haptics';
import { loadClipboardWriter } from '../services/clipboardNative';
import { cachedPartyPhoto, cachedPlacePhoto, resolvePartyPhoto } from '../services/partyPhotos';
import { prewarmVenueBundles } from '../services/venueInfo';
import { writeClipboard } from '../utils/clipboard';
import { confirmAction } from '../utils/confirmAction';
import { radius, shadow, spacing, touchSize, typography, fontFamily } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { PHOTO_LIST_WIDTH, photoUri, primaryPhoto } from '../utils/photos';
import { partyPhotoKey, partyPhotoSignature, partyPhotoTargets, type PartyPhotoTarget } from '../utils/partyPhoto';
import {
  canPlanPartyRoute,
  mergePartyItems,
  normalizePartyItems,
  optimisticVote,
  partyCountsLabel,
  partyInviteText,
  partyItemMeta,
  partyItemNames,
  partyLeaveLabel,
  partyMembersLabel,
  partyPlaceIds,
  partyRoutePlaces,
  partyRouteSkipped,
  partyRouteTitle,
  partyRoomHint,
  partyVoteLabel,
  pendingPartyItem,
  rankedPartyItems,
  type PartyRoomItem,
} from '../utils/partySimple';

export interface PartyRoomScreenProps {
  api: ApiClient;
  code: string;
  /** 내 저장 장소 — 사진·담기 목록에 새 요청 없이 바로 쓴다. */
  myPlaces: Place[];
  onClose: () => void;
  /** 득표 상위 곳을 기존 동선 화면으로 넘긴다. */
  onOpenRoute: (places: Place[], title: string) => void;
  onNotice: (message: string, tone?: 'info' | 'success' | 'error') => void;
  /** 나가거나 지웠다 — 목록도 다시 읽는다. */
  onGone: () => void;
}

/**
 * 파티 방(2026-12-14).
 *
 * 한눈에 끝나는 한 화면: 위에는 이름·초대, 가운데는 **멤버가 담은 맛집 한 줄 목록**,
 * 아래 고정 버튼 두 개(`맛집 담기` · `동선 짜기`).
 *
 * - ❤️ 는 누르는 **즉시** 화면에 반영하고(낙관적 UI) 서버 응답으로 조용히 맞춘다.
 * - 사진: 내가 담은 곳은 내 장소 사진에서 바로, 남이 담은 곳은 이름+좌표로 한 번씩 찾아
 *   채운다(`services/partyPhotos`). 못 찾으면 카테고리 아이콘으로 남는다.
 * - `맛집 담기`는 이미 받아 둔 내 장소에서 체크 → 올리는 순간 목록에 먼저 붙는다.
 * - `동선 짜기`는 득표 상위 곳을 `RouteScreen`에 그대로 넘긴다(서버 왕복 없이 0ms).
 */
export function PartyRoomScreen({ api, code, myPlaces, onClose, onOpenRoute, onNotice, onGone }: PartyRoomScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();

  const [party, setParty] = useState<PartyDetail | null>(null);
  const [items, setItems] = useState<PartyRoomItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const voting = useRef(new Set<string>());

  useAndroidBack(() => {
    if (addOpen) {
      setAddOpen(false);
      return true;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return true;
    }
    onClose();
    return true;
  });

  const apply = useCallback((detail: PartyDetail) => {
    setParty(detail);
    setItems(normalizePartyItems(detail.items));
  }, []);

  useEffect(() => {
    let active = true;
    setError(null);
    setMissing(false);
    void api
      .getParty(code)
      .then((detail) => {
        if (active) apply(detail);
      })
      .catch((failure: unknown) => {
        if (!active) return;
        if (failure instanceof ApiError && failure.status === 404) setMissing(true);
        else setError(toUserMessage(failure));
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [api, apply, code, retry]);

  const isMember = Boolean(party?.viewer.is_member ?? party?.is_member);
  const isOwner = useMemo(
    () => Boolean(party?.members.some((member) => member.is_me && member.is_owner)),
    [party],
  );
  const myName = useMemo(
    () => party?.members.find((member) => member.is_me)?.name ?? '나',
    [party],
  );
  const alreadyNames = useMemo(() => partyItemNames(items), [items]);

  /** ❤️ 토글: 화면 먼저, 서버 다음. 실패하면 조용히 되돌리고 한 줄로 알린다. */
  const vote = useCallback(
    async (item: PartyRoomItem) => {
      if (!party?.viewer.can_vote || item.pending || voting.current.has(item.id)) return;
      const liked = !item.voted_by_me;
      voting.current.add(item.id);
      hapticLight('select');
      setItems((current) => optimisticVote(current, item.id, liked));
      try {
        const response = await api.votePartyPlace(code, item.id, { liked });
        setItems((current) => mergePartyItems(current, response.items));
      } catch (failure) {
        setItems((current) => optimisticVote(current, item.id, !liked));
        onNotice(toUserMessage(failure), 'error');
      } finally {
        voting.current.delete(item.id);
      }
    },
    [api, code, onNotice, party],
  );

  /** 내 맛집 담기: 체크한 곳을 목록에 먼저 붙이고, 응답으로 맞춘다. */
  const addPlaces = useCallback(
    async (places: Place[]) => {
      if (places.length === 0) return;
      const optimistic = places.map((place) => pendingPartyItem(place, myName));
      setItems((current) => rankedPartyItems([...optimistic, ...current]));
      hapticLight('success');
      const results = await Promise.allSettled(
        places.map((place) => api.addPartyPlace(code, { place_id: place.id })),
      );
      const ok = results.filter((result) => result.status === 'fulfilled').length;
      const last = results.filter((result) => result.status === 'fulfilled').pop();
      if (last && last.status === 'fulfilled') {
        setItems((current) => mergePartyItems(current, last.value.items));
        setParty((current) => (current ? { ...current, place_count: last.value.place_count } : current));
      }
      if (ok > 0) {
        onNotice(ok === 1 ? '파티에 올렸어요' : `${ok}곳을 파티에 올렸어요`, 'success');
      }
      const failed = results.find((result) => result.status === 'rejected');
      if (failed && failed.status === 'rejected') {
        setItems((current) => current.filter((item) => !item.pending));
        onNotice(toUserMessage(failed.reason), 'error');
      }
    },
    [api, code, myName, onNotice],
  );

  /** 이걸로 동선 짜기 — 득표 상위 4곳을 기존 동선 화면으로 넘긴다. */
  const startRoute = useCallback(() => {
    if (!party) return;
    const places = partyRoutePlaces(items);
    if (places.length < 2 || !canPlanPartyRoute(items)) {
      onNotice('위치가 있는 곳이 2곳 이상이어야 동선을 짤 수 있어요', 'info');
      return;
    }
    const skipped = partyRouteSkipped(items);
    if (skipped > 0) onNotice(`위치가 없는 ${skipped}곳은 동선에서 뺐어요`, 'info');
    hapticLight('tap');
    onOpenRoute(places, partyRouteTitle(party.title));
  }, [items, onNotice, onOpenRoute, party]);

  const copyInvite = useCallback(async () => {
    if (!party) return;
    const copied = await writeClipboard(loadClipboardWriter, partyInviteText(party));
    onNotice(
      copied ? '초대 링크를 복사했어요' : '복사하지 못했어요. 초대 코드를 직접 알려 주세요',
      copied ? 'success' : 'info',
    );
  }, [onNotice, party]);

  const shareInvite = useCallback(async () => {
    if (!party) return;
    try {
      await Share.share({ message: partyInviteText(party), title: party.title });
    } catch (failure) {
      onNotice(toUserMessage(failure), 'error');
    }
  }, [onNotice, party]);

  const join = useCallback(async () => {
    if (joining) return;
    setJoining(true);
    hapticLight('tap');
    try {
      const joined = await api.joinParty(code);
      apply(joined);
      onNotice(joined.message || '파티에 참여했어요', 'success');
    } catch (failure) {
      onNotice(toUserMessage(failure), 'error');
    } finally {
      setJoining(false);
    }
  }, [api, apply, code, joining, onNotice]);

  /** 나가기·삭제 — 되돌릴 수 없으므로 한 번 묻는다. */
  const leaveOrDelete = useCallback(() => {
    if (!party || leaving) return;
    setMenuOpen(false);
    const owner = isOwner;
    confirmAction({
      title: owner ? '파티를 지울까요?' : '파티에서 나갈까요?',
      message: owner
        ? '담은 곳과 투표가 함께 사라져요. 멤버들에게도 보이지 않아요.'
        : '다시 참여하려면 초대 링크가 필요해요.',
      confirmLabel: owner ? '지우기' : '나가기',
      onConfirm: () => {
        setLeaving(true);
        void (owner ? api.deleteParty(code) : api.leaveParty(code))
          .then(() => {
            onNotice(owner ? '파티를 지웠어요' : '파티에서 나왔어요', 'success');
            onGone();
            onClose();
          })
          .catch((failure: unknown) => onNotice(toUserMessage(failure), 'error'))
          .finally(() => setLeaving(false));
      },
    });
  }, [api, code, isOwner, leaving, onGone, onClose, onNotice, party]);

  const photoById = useMemo(() => {
    const map = new Map<string, Place>();
    for (const place of myPlaces) map.set(place.id, place);
    return map;
  }, [myPlaces]);

  /** 이미 사진을 아는 내 장소 id — 이 줄은 사진을 더 물어볼 필요가 없다. */
  const ownedPhotoIds = useMemo(() => {
    const ids = new Set<string>();
    for (const place of myPlaces) if (primaryPhoto(place.photos)) ids.add(place.id);
    return ids;
  }, [myPlaces]);

  const photoTargets = useMemo(
    () => partyPhotoTargets(items, { hasPhoto: ownedPhotoIds }),
    [items, ownedPhotoIds],
  );
  // 후보가 그대로면(❤️ 한 번 누른 것만으로는) 사진을 다시 묻지 않는다.
  const photoSignature = useMemo(() => partyPhotoSignature(photoTargets), [photoTargets]);
  const photoTargetsRef = useRef(photoTargets);
  photoTargetsRef.current = photoTargets;
  /** 열쇠(`place:`·`geo:`) → 그려 쓸 사진 주소. */
  const [storePhotos, setStorePhotos] = useState<Record<string, string>>({});

  useEffect(() => {
    const targets = photoTargetsRef.current;
    if (targets.length === 0) return undefined;
    let alive = true;
    const remember = (entries: Array<[string, string | null]>) => {
      if (!alive) return;
      setStorePhotos((current) => {
        let next: Record<string, string> | null = null;
        for (const [key, uri] of entries) {
          if (!uri || current[key]) continue;
          next = next ?? { ...current };
          next[key] = uri;
        }
        return next ?? current;
      });
    };
    // 이미 받아 둔 사진은 첫 렌더에서 바로.
    remember(targets.map((target) => [target.key, cachedPartyPhoto(target.key)] as [string, string | null]));

    const placeTargets = targets.filter(
      (target): target is Extract<PartyPhotoTarget, { kind: 'place' }> => target.kind === 'place',
    );
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (placeTargets.length > 0) {
      // 내 장소 사진: **한 요청**(venue-bundles)으로 미리 받고, 서버가 백그라운드에서 채우면
      // 잠시 뒤 캐시만 다시 읽는다(추가 요청 0회).
      const readCache = () => remember(
        placeTargets.map((target) => [target.key, cachedPlacePhoto(api.baseUrl, target.placeId)]),
      );
      void prewarmVenueBundles(api, placeTargets.map((target) => target.placeId))
        .then(({ pending }) => {
          if (!alive) return;
          readCache();
          if (pending.length > 0) timer = setTimeout(readCache, 1800);
        })
        .catch(() => undefined);
    }

    // 남이 담은 곳: 이름+좌표로 지도 이름표를 물어 네이버 플레이스 사진을 받는다(두 줄씩).
    const geoTargets = targets.filter(
      (target): target is Extract<PartyPhotoTarget, { kind: 'geo' }> => target.kind === 'geo',
    );
    void Promise.all([0, 1].map(async (lane) => {
      for (let index = lane; index < geoTargets.length; index += 2) {
        const target = geoTargets[index];
        if (!target) continue;
        const uri = await resolvePartyPhoto(api, target);
        if (!alive) return;
        if (uri) remember([[target.key, uri]]);
      }
    }));

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [api, photoSignature]);

  const memberIds = useMemo(() => partyPlaceIds(items), [items]);

  const headerHint = party
    ? isMember
      ? partyMembersLabel(party.members, party.member_count, party.place_count)
      : partyCountsLabel(party.member_count, party.place_count)
    : '';

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale accessibilityRole="button" accessibilityLabel="파티 목록으로" onPress={onClose} style={styles.round}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" kind="display" style={styles.title} numberOfLines={1}>
            {party?.title ?? '파티'}
          </Text>
          {headerHint ? <Text style={styles.hint} numberOfLines={1}>{headerHint}</Text> : null}
        </View>
        {party ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="초대 링크 보내기"
            onPress={() => void shareInvite()}
            hitSlop={6}
            style={styles.sharePill}
          >
            <Ionicons name="share-outline" size={16} color={colors.ink} />
            <Text kind="tight" style={styles.sharePillText} numberOfLines={1}>초대</Text>
          </PressableScale>
        ) : null}
        {party && isMember ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={menuOpen ? '파티 메뉴 닫기' : '파티 메뉴 열기'}
            accessibilityState={{ expanded: menuOpen }}
            onPress={() => {
              hapticLight('select');
              setMenuOpen((open) => !open);
            }}
            style={styles.round}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={colors.inkSoft} />
          </PressableScale>
        ) : null}
      </View>

      {menuOpen && party && isMember ? (
        <View style={styles.menu}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="초대 코드 복사"
            onPress={() => void copyInvite()}
            style={styles.menuRow}
          >
            <Ionicons name="link-outline" size={16} color={colors.inkSoft} />
            <Text style={styles.menuText}>초대 코드 복사</Text>
            <Text kind="tight" style={styles.menuCode}>{party.invite_code.toUpperCase()}</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={partyLeaveLabel(isOwner)}
            onPress={leaveOrDelete}
            style={styles.menuRow}
          >
            <Ionicons name={isOwner ? 'trash-outline' : 'exit-outline'} size={16} color={colors.danger} />
            <Text style={[styles.menuText, styles.menuDanger]}>{partyLeaveLabel(isOwner)}</Text>
          </PressableScale>
        </View>
      ) : null}

      {loading ? (
        <ListLoading rows={4} />
      ) : missing ? (
        <View style={styles.state}>
          <Text style={styles.stateTitle}>파티를 찾을 수 없어요</Text>
          <Text style={styles.stateBody}>초대 링크가 만료됐어요</Text>
        </View>
      ) : error && !party ? (
        <View style={styles.state}>
          <ErrorNotice message={error} onRetry={() => setRetry((value) => value + 1)} centered />
        </View>
      ) : party ? (
        <>
          {!isMember ? (
            <View style={styles.preview}>
              <Ionicons name="people-outline" size={16} color={colors.accentDark} />
              <Text style={styles.previewText} numberOfLines={2}>초대받은 파티예요</Text>
            </View>
          ) : null}
          <ScrollView
            contentContainerStyle={styles.content}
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
            {items.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.stateTitle}>아직 담긴 곳이 없어요</Text>
              </View>
            ) : (
              <Text style={styles.sectionHint}>{partyRoomHint(party)}</Text>
            )}
            {items.map((item) => {
              const own = item.place_id ? photoById.get(item.place_id) : undefined;
              const ownPhoto = primaryPhoto(own?.photos);
              const key = partyPhotoKey(item);
              const stored = key ? storePhotos[key] : undefined;
              const photo = ownPhoto
                ? photoUri(api.baseUrl, ownPhoto, { width: PHOTO_LIST_WIDTH })
                : stored ?? null;
              const voted = item.voted_by_me;
              return (
                <View key={item.id} style={[styles.row, item.pending ? styles.rowPending : null]}>
                  {photo ? (
                    <AppImage
                      uri={photo}
                      style={styles.thumb}
                      tintSeed={item.id}
                      accessibilityLabel={`${item.name} 사진`}
                    />
                  ) : (
                    <View style={[styles.thumb, styles.thumbIcon]}>
                      <Ionicons name={categoryIcon(item.category)} size={20} color={colors.inkFaint} />
                    </View>
                  )}
                  <View style={styles.rowText}>
                    <Text style={styles.rowName} numberOfLines={1}>{item.name}</Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>{partyItemMeta(item)}</Text>
                  </View>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={partyVoteLabel(item)}
                    accessibilityState={{ selected: voted, disabled: !party.viewer.can_vote }}
                    disabled={!party.viewer.can_vote}
                    onPress={() => void vote(item)}
                    hitSlop={6}
                    style={[styles.vote, voted ? styles.voteOn : null]}
                  >
                    <Ionicons
                      name={voted ? 'heart' : 'heart-outline'}
                      size={16}
                      color={voted ? colors.accent : colors.inkSoft}
                    />
                    <Text kind="tight" style={[styles.voteText, voted ? styles.voteTextOn : null]}>
                      {item.vote_count}
                    </Text>
                  </PressableScale>
                </View>
              );
            })}
          </ScrollView>

          <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
            {isMember ? (
              <>
                <View style={styles.footerSlot}>
                  <Button
                    label="맛집 담기"
                    icon="add"
                    variant="secondary"
                    onPress={() => {
                      hapticLight('tap');
                      setAddOpen(true);
                    }}
                    fullWidth
                  />
                </View>
                <View style={styles.footerSlot}>
                  <Button
                    label="동선 짜기"
                    icon="navigate"
                    disabled={!canPlanPartyRoute(items)}
                    onPress={startRoute}
                    fullWidth
                  />
                </View>
              </>
            ) : (
              <Button
                label="파티 참여하기"
                icon="people-outline"
                loading={joining}
                onPress={() => void join()}
                fullWidth
              />
            )}
          </View>

          {addOpen ? (
            <PartyAddSheet
              places={myPlaces.filter((place) => !memberIds.has(place.id) && !place.is_sample)}
              already={alreadyNames}
              baseUrl={api.baseUrl}
              onAdd={addPlaces}
              onClose={() => setAddOpen(false)}
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
  round: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 1, paddingRight: spacing.xs },
  title: { ...typography.title, fontSize: 27, lineHeight: 34, letterSpacing: -0.65, color: colors.ink },
  hint: { ...typography.caption, fontSize: 12, lineHeight: 18, fontFamily: fontFamily.medium, color: colors.inkFaint },
  sharePill: {
    height: 32,
    minWidth: 64,
    // 제목이 길어도 `초대` 글자가 절대 줄어들지 않게 폭을 고정한다.
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 12,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  sharePillText: { ...typography.caption, fontSize: 12, lineHeight: 18, color: colors.ink, fontFamily: fontFamily.bold },
  menu: {
    marginHorizontal: spacing.screen,
    marginBottom: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: 'hidden',
    ...shadow.sm,
  },
  menuRow: {
    minHeight: touchSize,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  menuText: { flex: 1, ...typography.body, color: colors.ink },
  menuDanger: { color: colors.danger, fontFamily: fontFamily.medium },
  menuCode: {
    ...typography.caption,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    borderRadius: radius.chip, borderCurve: 'continuous',
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  preview: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginHorizontal: spacing.screen,
    marginBottom: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.accentSoft,
  },
  previewText: { flex: 1, ...typography.small, color: colors.accentDark },
  content: { paddingHorizontal: spacing.screen, paddingBottom: spacing.xl, gap: spacing.sm },
  sectionHint: { ...typography.small, fontSize: 12, lineHeight: 18, fontFamily: fontFamily.medium, color: colors.inkFaint, paddingVertical: spacing.xs },
  empty: { paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.xs },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xs, padding: spacing.screen },
  stateTitle: { ...typography.heading, color: colors.ink },
  stateBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  // 2026-12-20 시안: 회색 라운드 15px 줄 — 썸네일 48px(라운드 11) · 제목 15px 굵게 · 보조 12px · 오른쪽 하트 알약.
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: spacing.sm,
    borderRadius: 16, borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  rowPending: { opacity: 0.6 },
  thumb: { width: 48, height: 48, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  thumbIcon: { alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  rowName: { ...typography.body, fontSize: 15, fontFamily: fontFamily.bold, letterSpacing: 0, lineHeight: 20, color: colors.ink },
  rowMeta: { ...typography.small, fontSize: 12, lineHeight: 17, fontFamily: fontFamily.medium, color: colors.inkFaint },
  vote: {
    minWidth: 52,
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  voteOn: { backgroundColor: colors.accentSoft, borderColor: colors.accentSoft },
  voteText: { ...typography.caption, fontSize: 12, lineHeight: 16, color: colors.inkFaint, fontFamily: fontFamily.bold, fontVariant: ['tabular-nums'] },
  voteTextOn: { color: colors.accentDark },
  footer: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  footerSlot: { flex: 1 },
});
