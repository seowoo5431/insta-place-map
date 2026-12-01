import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type {
  PartyDetail,
  PartyItem,
  PartySummary,
  Place,
  ReferralSummary,
  RoutePlan,
} from '../api/types';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { PressableScale } from '../components/PressableScale';
import { FadeView } from '../components/FadeView';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionPreference } from '../hooks/useMotionPreference';
import { loadClipboardWriter } from '../services/clipboardNative';
import { hapticLight } from '../services/haptics';
import { writeClipboard } from '../utils/clipboard';
import {
  matchLabel,
  overlapLabel,
  partySummaryText,
  partyTitleError,
  rankBadge,
  rankMedal,
  referralShareText,
} from '../utils/party';
import { colors, radius, shadow, spacing, touchSize, typography } from '../theme';

export interface PartyScreenProps {
  api: ApiClient;
  /** 초대 링크·코드로 들어왔을 때 바로 열 파티. */
  initialCode?: string | null;
  /** 비로그인 열람자 구분용 기기 키(지금은 참여 뒤에만 투표). */
  viewerKey?: string | null;
  onClose: () => void;
  /** 파티에 후보를 올리거나 투표해 내 지도 화면도 새로 고칠 때. */
  onChanged?: () => void;
}

type View_ = { kind: 'list' } | { kind: 'detail'; code: string };

/**
 * 파티(모임) 공동 지도 · 투표 · 취향 매칭 화면.
 *
 * - 초대 코드 하나로 모인다. 코드를 복사/공유하면 카톡에서 바로 들어온다.
 * - ① 내 땅콩에서 1탭으로 후보 올리기 ② `여기 가자 ❤️` 투표와 1·2·3등 배지
 *   ③ `우리 취향 OO% 일치 🥜` 요약 카드 ④ 득표 상위로 동선 짜기.
 * - 디자인은 화이트 미니멀: 면(카드)과 여백으로 나누고, 액션만 딥 차콜/앰버로 좁게 쓴다.
 */
export function PartyScreen({ api, initialCode = null, viewerKey = null, onClose, onChanged }: PartyScreenProps) {
  const insets = useSafeAreaInsets();
  const motion = useMotionPreference();

  const [view, setView] = useState<View_>(initialCode ? { kind: 'detail', code: initialCode } : { kind: 'list' });
  const [parties, setParties] = useState<PartySummary[]>([]);
  const [party, setParty] = useState<PartyDetail | null>(null);
  const [referral, setReferral] = useState<ReferralSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 만들기 폼
  const [title, setTitle] = useState('');
  const [meetDate, setMeetDate] = useState('');
  const [memo, setMemo] = useState('');
  // 후보 올리기: 내 땅콩 목록
  const [pickerOpen, setPickerOpen] = useState(false);
  const [myPlaces, setMyPlaces] = useState<Place[] | null>(null);
  // 동선
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  // 친구 추천코드 입력(딥링크가 안 되는 환경의 백업)
  const [friendCode, setFriendCode] = useState('');

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const [list, mine] = await Promise.all([
        api.listParties(),
        api.referralMe().catch(() => null),
      ]);
      setParties(list.items);
      setReferral(mine);
      setError(null);
    } catch (err) {
      setError(toUserMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  const loadParty = useCallback(
    async (code: string) => {
      setLoading(true);
      try {
        const detail = await api.getParty(code, { viewerKey });
        setParty(detail);
        setError(null);
      } catch (err) {
        setError(toUserMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [api, viewerKey],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (view.kind === 'detail') void loadParty(view.code);
  }, [view, loadParty]);

  useAndroidBack(onClose);

  const items = party?.items ?? [];
  const top = useMemo(() => items.slice(0, 3), [items]);
  const match = party?.match ?? null;
  const overlap = overlapLabel(match?.overlap_count ?? 0);

  const openParty = useCallback((code: string) => {
    setParty(null);
    setPlan(null);
    setNotice(null);
    setView({ kind: 'detail', code });
  }, []);

  const backToList = useCallback(() => {
    setView({ kind: 'list' });
    setParty(null);
    setPlan(null);
    void loadList();
  }, [loadList]);

  const copy = useCallback(async (text: string, message: string) => {
    const ok = await writeClipboard(loadClipboardWriter, text);
    setNotice(ok ? message : '복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요.');
    hapticLight('tap');
  }, []);

  const share = useCallback(async (message: string, titleText: string) => {
    try {
      await Share.share({ message, title: titleText });
    } catch (err) {
      setNotice(toUserMessage(err));
    }
  }, []);

  const create = useCallback(async () => {
    const problem = partyTitleError(title);
    if (problem) {
      setNotice(problem);
      return;
    }
    setBusy('create');
    setNotice(null);
    try {
      const created = await api.createParty({
        title: title.trim(),
        memo: memo.trim() || null,
        meet_date: meetDate.trim() || null,
      });
      setTitle('');
      setMemo('');
      setMeetDate('');
      setParty(created);
      setPlan(null);
      setView({ kind: 'detail', code: created.invite_code });
      setNotice('파티를 만들었어요! 초대 코드를 친구에게 보내 보세요.');
      onChanged?.();
      void loadList();
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setBusy(null);
    }
  }, [api, loadList, meetDate, memo, onChanged, title]);

  const join = useCallback(async () => {
    if (!party) return;
    setBusy('join');
    setNotice(null);
    try {
      const joined = await api.joinParty(party.invite_code);
      setParty(joined);
      setNotice(joined.message);
      hapticLight('success');
      onChanged?.();
      void loadList();
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setBusy(null);
    }
  }, [api, loadList, onChanged, party]);

  const openPicker = useCallback(async () => {
    setPickerOpen((open) => !open);
    if (myPlaces !== null) return;
    try {
      const response = await api.listPlaces({ limit: 200 });
      setMyPlaces(response.items.filter((place) => !place.is_sample));
    } catch (err) {
      setNotice(toUserMessage(err));
      setMyPlaces([]);
    }
  }, [api, myPlaces]);

  const addPlace = useCallback(
    async (placeId: string) => {
      if (!party) return;
      setBusy(placeId);
      setNotice(null);
      try {
        const response = await api.addPartyPlace(party.invite_code, { place_id: placeId });
        setParty(response);
        setNotice(response.message);
        hapticLight('success');
        setPickerOpen(false);
        onChanged?.();
      } catch (err) {
        setNotice(toUserMessage(err));
      } finally {
        setBusy(null);
      }
    },
    [api, onChanged, party],
  );

  const vote = useCallback(
    async (item: PartyItem) => {
      if (!party) return;
      hapticLight('select');
      setBusy(item.id);
      // 낙관적 반영: 손끝 반응이 서버 왕복을 기다리지 않게.
      const optimistic = party.items.map((row) =>
        row.id === item.id
          ? { ...row, voted_by_me: !row.voted_by_me, vote_count: row.vote_count + (row.voted_by_me ? -1 : 1) }
          : row,
      );
      setParty({ ...party, items: optimistic });
      try {
        const result = await api.votePartyPlace(party.invite_code, item.id, { liked: !item.voted_by_me });
        setParty((current) => (current ? { ...current, items: result.items } : current));
      } catch (err) {
        setNotice(toUserMessage(err));
        await loadParty(party.invite_code);
      } finally {
        setBusy(null);
      }
    },
    [api, loadParty, party],
  );

  const planRoute = useCallback(async () => {
    if (!party) return;
    setBusy('route');
    setNotice(null);
    try {
      const result = await api.planPartyRoute(party.invite_code, { limit: 4, mode: 'walk' });
      setPlan(result);
      hapticLight('success');
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setBusy(null);
    }
  }, [api, party]);

  const applyFriendCode = useCallback(async () => {
    setBusy('referral');
    setNotice(null);
    try {
      const result = await api.applyReferral(friendCode.trim());
      setReferral(result);
      setFriendCode('');
      setNotice(result.message);
      hapticLight('success');
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setBusy(null);
    }
  }, [api, friendCode]);

  const summaryText = party
    ? partySummaryText({
        title: party.title,
        invite_code: party.invite_code,
        top: items.map((item) => ({ name: item.name, vote_count: item.vote_count, rank: item.rank })),
        matchPercent: match?.match_percent ?? null,
      })
    : '';

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view.kind === 'detail' ? '파티 목록으로' : '뒤로'}
          onPress={view.kind === 'detail' ? backToList : onClose}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.title}>{view.kind === 'detail' ? party?.title ?? '파티' : '파티·모임'}</Text>
          <Text style={styles.subtitle}>같이 갈 땅에 콩 찍고, 투표로 정해요</Text>
        </View>
        <View style={styles.headerPeanut}>
          <PeanutCharacter state="idle" size={36} animated={motion.animated} />
        </View>
      </View>

      {notice ? (
        <FadeView style={styles.notice} rise={4} animated={motion.animated}>
          <Ionicons name="sparkles-outline" size={14} color={colors.accentDark} />
          <Text style={styles.noticeText}>{notice}</Text>
        </FadeView>
      ) : null}
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => (view.kind === 'detail' ? void loadParty(view.code) : void loadList())}
          >
            <Text style={styles.retry}>다시 시도</Text>
          </Pressable>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        {view.kind === 'list' ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>새 파티 만들기</Text>
              <Text style={styles.cardHint}>이름과 날짜만 넣으면 초대 코드가 바로 나와요.</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="예) 이번 주 토요일 성수 모임"
                placeholderTextColor={colors.inkFaint}
                maxLength={60}
                style={[styles.input, styles.inputGap]}
                accessibilityLabel="파티 이름"
              />
              <TextInput
                value={meetDate}
                onChangeText={setMeetDate}
                placeholder="만나는 날 (예: 12/5 오후 3시)"
                placeholderTextColor={colors.inkFaint}
                maxLength={40}
                style={[styles.input, styles.inputGap]}
                accessibilityLabel="만나는 날"
              />
              <TextInput
                value={memo}
                onChangeText={setMemo}
                placeholder="한줄 메모 (선택)"
                placeholderTextColor={colors.inkFaint}
                maxLength={200}
                style={[styles.input, styles.inputGap]}
                accessibilityLabel="파티 메모"
              />
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="파티 만들기"
                accessibilityState={{ busy: busy === 'create', disabled: busy !== null }}
                disabled={busy !== null}
                onPress={() => void create()}
                style={[styles.primaryButton, busy ? styles.inactive : null]}
              >
                {busy === 'create' ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <Text style={styles.primaryText}>파티 만들고 초대 코드 받기</Text>
                )}
              </PressableScale>
            </View>

            {referral ? <ReferralCard referral={referral} onCopy={copy} onShare={share} /> : null}

            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>내 파티</Text>
              {loading ? <ActivityIndicator color={colors.accent} /> : null}
            </View>
            {parties.length === 0 && !loading ? (
              <View style={styles.emptyBox}>
                <PeanutCharacter state="idle" size={56} animated={motion.animated} />
                <Text style={styles.emptyTitle}>아직 만든 파티가 없어요</Text>
                <Text style={styles.emptyBody}>친구와 갈 곳, 파티로 모아 투표해 보세요.</Text>
              </View>
            ) : null}
            {parties.map((row) => (
              <PressableScale
                key={row.id}
                accessibilityRole="button"
                accessibilityLabel={`${row.title} 파티 열기`}
                onPress={() => openParty(row.invite_code)}
                style={styles.partyRow}
              >
                <View style={styles.partyMark}>
                  <Ionicons name="people" size={16} color={colors.accentDark} />
                </View>
                <View style={styles.partyBody}>
                  <Text style={styles.partyTitle} numberOfLines={1}>
                    {row.title}
                  </Text>
                  <Text style={styles.partyMeta} numberOfLines={1}>
                    {[row.meet_date, `${row.member_count}명`, `${row.place_count}곳`].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Text style={styles.codePill}>{row.invite_code}</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
              </PressableScale>
            ))}

            <View style={styles.friendCard}>
              <Text style={styles.cardTitle}>친구 코드 넣기</Text>
              <Text style={styles.cardHint}>초대 링크가 안 열리는 환경이면 코드를 직접 넣어 주세요.</Text>
              <View style={styles.friendRow}>
                <TextInput
                  value={friendCode}
                  onChangeText={setFriendCode}
                  placeholder="PN-AB3K"
                  placeholderTextColor={colors.inkFaint}
                  autoCapitalize="characters"
                  maxLength={20}
                  style={[styles.input, styles.friendInput]}
                  accessibilityLabel="친구 추천코드"
                />
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="추천코드 적용"
                  accessibilityState={{ busy: busy === 'referral', disabled: busy !== null || !friendCode.trim() }}
                  disabled={busy !== null || !friendCode.trim()}
                  onPress={() => void applyFriendCode()}
                  style={[styles.applyButton, busy !== null || !friendCode.trim() ? styles.inactive : null]}
                >
                  <Text style={styles.applyText}>적용</Text>
                </PressableScale>
              </View>
              {referral?.applied_code ? (
                <Text style={styles.appliedText}>적용한 코드: {referral.applied_code}</Text>
              ) : null}
            </View>
          </>
        ) : !party ? (
          <View style={styles.emptyBox}>
            {loading ? <ActivityIndicator color={colors.accent} /> : null}
            <Text style={styles.emptyBody}>{loading ? '파티를 불러오는 중' : '파티를 열지 못했어요.'}</Text>
          </View>
        ) : (
          <>
            <View style={styles.heroCard}>
              <View style={styles.heroTop}>
                <View style={styles.heroText}>
                  <Text style={styles.heroTitle} numberOfLines={1}>
                    {party.title}
                  </Text>
                  <Text style={styles.heroMeta}>
                    {[party.meet_date, `${party.member_count}명`, `${party.place_count}곳`]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <PeanutCharacter state="idle" size={44} animated={motion.animated} />
              </View>
              <View style={styles.codeRow}>
                <Text selectable style={styles.codeLarge}>
                  {party.invite_code}
                </Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="초대 코드 복사"
                  onPress={() => void copy(party.invite_code, '초대 코드를 복사했어요.')}
                  style={styles.codeButton}
                >
                  <Ionicons name="copy-outline" size={15} color={colors.ink} />
                  <Text style={styles.codeButtonText}>복사</Text>
                </PressableScale>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="파티 초대 공유"
                  onPress={() => void share(party.share_text, party.title)}
                  style={[styles.codeButton, styles.codeButtonPrimary]}
                >
                  <Ionicons name="share-social-outline" size={15} color={colors.onPrimary} />
                  <Text style={[styles.codeButtonText, styles.codeButtonTextPrimary]}>공유</Text>
                </PressableScale>
              </View>
              {party.memo ? <Text style={styles.heroMemo}>{party.memo}</Text> : null}

              {!party.is_member ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="파티 1초 참여"
                  accessibilityState={{ busy: busy === 'join' }}
                  onPress={() => void join()}
                  style={styles.joinButton}
                >
                  {busy === 'join' ? (
                    <ActivityIndicator size="small" color={colors.onPrimary} />
                  ) : (
                    <Text style={styles.primaryText}>1초 만에 참여하기</Text>
                  )}
                </PressableScale>
              ) : null}
            </View>

            <View style={styles.membersRow}>
              {party.members.map((member, index) => (
                <View key={`${member.name}-${index}`} style={styles.memberChip}>
                  <Text style={styles.memberName}>{member.is_me ? '나' : member.name}</Text>
                  {member.match ? (
                    <Text style={styles.memberMatch}>{member.match.match_percent}%</Text>
                  ) : null}
                </View>
              ))}
            </View>

            {match ? (
              <View style={styles.matchCard}>
                <View style={styles.matchHead}>
                  <Text style={styles.matchTitle}>{matchLabel(match.match_percent)}</Text>
                  {overlap ? <Text style={styles.matchBadge}>{overlap}</Text> : null}
                </View>
                <Text style={styles.matchBody}>
                  {match.overlap_places.length > 0
                    ? match.overlap_places
                        .slice(0, 3)
                        .map((place) => place.name)
                        .join(' · ')
                    : '아직 겹치는 곳이 없어요. 서로의 땅을 더 찍어 보세요.'}
                </Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="취향 요약 공유"
                  onPress={() => void share(summaryText, `${party.title} 요약`)}
                  style={styles.matchShare}
                >
                  <Ionicons name="share-outline" size={14} color={colors.accentDark} />
                  <Text style={styles.matchShareText}>요약 카드 공유</Text>
                </PressableScale>
              </View>
            ) : null}

            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>후보 {items.length}곳</Text>
              {party.is_member ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="내 땅콩에서 후보 올리기"
                  onPress={() => void openPicker()}
                  style={styles.addPill}
                >
                  <Ionicons name="add" size={15} color={colors.ink} />
                  <Text style={styles.addPillText}>내 땅콩에서</Text>
                </PressableScale>
              ) : null}
            </View>

            {pickerOpen ? (
              <View style={styles.picker}>
                {myPlaces === null ? (
                  <ActivityIndicator color={colors.accent} />
                ) : myPlaces.length === 0 ? (
                  <Text style={styles.emptyBody}>내 땅콩에 담은 곳이 없어요. 먼저 링크로 콩을 찍어 보세요.</Text>
                ) : (
                  myPlaces.slice(0, 30).map((place) => (
                    <Pressable
                      key={place.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${place.name} 파티에 올리기`}
                      onPress={() => void addPlace(place.id)}
                      style={styles.pickerRow}
                    >
                      <Text style={styles.pickerName} numberOfLines={1}>
                        {place.name}
                      </Text>
                      <Text style={styles.pickerMeta} numberOfLines={1}>
                        {[place.region, place.category].filter(Boolean).join(' · ')}
                      </Text>
                      {busy === place.id ? (
                        <ActivityIndicator size="small" color={colors.accent} />
                      ) : (
                        <Ionicons name="add-circle-outline" size={18} color={colors.inkSoft} />
                      )}
                    </Pressable>
                  ))
                )}
              </View>
            ) : null}

            {items.length === 0 ? (
              <View style={styles.emptyBox}>
                <PeanutCharacter state="idle" size={52} animated={motion.animated} />
                <Text style={styles.emptyTitle}>아직 후보가 없어요</Text>
                <Text style={styles.emptyBody}>내 땅콩에서 한 곳을 올려 같이 골라 보세요.</Text>
              </View>
            ) : (
              items.map((item) => (
                <View key={item.id} style={[styles.item, item.voted_by_me ? styles.itemVoted : null]}>
                  <View style={[styles.rank, item.rank <= 3 ? styles.rankTop : null]}>
                    <Text style={[styles.rankText, item.rank <= 3 ? styles.rankTextTop : null]}>
                      {rankBadge(item.rank) ?? item.rank}
                    </Text>
                  </View>
                  <View style={styles.itemBody}>
                    <Text style={styles.itemName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.itemMeta} numberOfLines={1}>
                      {[item.region, item.category, item.added_by_name].filter(Boolean).join(' · ')}
                    </Text>
                    {item.note ? (
                      <Text style={styles.itemNote} numberOfLines={2}>
                        {item.note}
                      </Text>
                    ) : null}
                  </View>
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={`${item.name} 여기 가고 싶어`}
                    accessibilityState={{ selected: item.voted_by_me, busy: busy === item.id }}
                    disabled={!party.is_member || busy === item.id}
                    onPress={() => void vote(item)}
                    style={[
                      styles.voteButton,
                      item.voted_by_me ? styles.voteButtonOn : null,
                      !party.is_member ? styles.inactive : null,
                    ]}
                  >
                    <Ionicons
                      name={item.voted_by_me ? 'heart' : 'heart-outline'}
                      size={17}
                      color={item.voted_by_me ? colors.coral : colors.inkSoft}
                    />
                    <Text style={[styles.voteCount, item.voted_by_me ? styles.voteCountOn : null]}>
                      {item.vote_count}
                    </Text>
                  </PressableScale>
                </View>
              ))
            )}

            {party.is_member && items.length > 0 ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="득표 상위로 동선 짜기"
                accessibilityState={{ busy: busy === 'route' }}
                disabled={busy !== null}
                onPress={() => void planRoute()}
                style={styles.routeButton}
              >
                {busy === 'route' ? (
                  <ActivityIndicator size="small" color={colors.ink} />
                ) : (
                  <>
                    <Ionicons name="git-branch-outline" size={16} color={colors.ink} />
                    <Text style={styles.routeText}>득표 상위로 동선 짜기</Text>
                  </>
                )}
              </PressableScale>
            ) : null}

            {plan ? (
              <View style={styles.planCard}>
                <Text style={styles.planTitle}>
                  {plan.total.stop_count}곳 · {plan.total.distance_label} · {plan.total.duration_min}분
                </Text>
                {plan.stops.map((stop) => (
                  <View key={stop.place_id ?? stop.order} style={styles.planStop}>
                    <Text style={styles.planOrder}>{rankMedal(stop.order) ?? `${stop.order}.`}</Text>
                    <Text style={styles.planName} numberOfLines={1}>
                      {stop.name}
                    </Text>
                    <Text style={styles.planLeg}>
                      {stop.segment_from_prev.distance_label ?? '출발'}
                    </Text>
                  </View>
                ))}
                <Text style={styles.planHint}>직선 거리·평균 속도 기준 어림값이에요.</Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** 내 추천코드 카드: 원탭 복사 + 공유 + 초대한 친구 수 + 7일 패스 상태. */
function ReferralCard({
  referral,
  onCopy,
  onShare,
}: {
  referral: ReferralSummary;
  onCopy: (text: string, message: string) => Promise<void>;
  onShare: (message: string, title: string) => Promise<void>;
}) {
  const active = referral.reward.status === 'active';
  return (
    <View style={styles.referralCard}>
      <View style={styles.referralHead}>
        <Text style={styles.cardTitle}>내 추천코드</Text>
        <Text style={[styles.rewardPill, active ? styles.rewardPillOn : null]}>
          {active ? '7일 패스 사용 중' : '친구 1명 = 7일 패스'}
        </Text>
      </View>
      <Text selectable style={styles.referralCode}>
        {referral.code}
      </Text>
      <Text style={styles.cardHint}>
        내 코드 넣고 땅콩 시작하면 둘 다 혜택! 지금까지 {referral.invited_count}명이 함께해요.
      </Text>
      <View style={styles.referralActions}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="내 추천코드 복사"
          onPress={() => void onCopy(referral.code, '추천코드를 복사했어요.')}
          style={styles.referralGhost}
        >
          <Ionicons name="copy-outline" size={14} color={colors.ink} />
          <Text style={styles.referralGhostText}>코드 복사</Text>
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="추천코드 공유"
          onPress={() => void onShare(referralShareText(referral.code), '땅콩 추천코드')}
          style={styles.referralPrimary}
        >
          <Ionicons name="share-social-outline" size={14} color={colors.onPrimary} />
          <Text style={styles.referralPrimaryText}>친구에게 보내기</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  // 헤더 땅콩이: 숨쉬기·갸우뚱이 제목 줄과 붙지 않게 40px 상자에 가운데 정렬.
  headerPeanut: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  notice: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.peanutSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  noticeText: { ...typography.micro, color: colors.accentDark, flex: 1, lineHeight: 17 },
  errorBanner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: { ...typography.micro, color: colors.danger, flex: 1, fontWeight: '400' },
  retry: { ...typography.micro, color: colors.danger, textDecorationLine: 'underline' },
  body: { padding: spacing.lg, gap: spacing.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: 2 },
  cardTitle: { ...typography.subtitle, color: colors.ink },
  cardHint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 17 },
  input: {
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  inputGap: { marginTop: spacing.sm },
  primaryButton: {
    marginTop: spacing.md,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
  inactive: { opacity: 0.5 },
  referralCard: {
    backgroundColor: colors.peanutSoft,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: 4,
  },
  referralHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  rewardPill: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  rewardPillOn: { color: colors.mintDeep, backgroundColor: colors.mintSoft },
  referralCode: {
    ...typography.display,
    fontSize: 26,
    color: colors.peanutDeep,
    letterSpacing: 1,
    marginTop: 4,
  },
  referralActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  referralGhost: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  referralGhostText: { ...typography.small, color: colors.ink, fontWeight: '700' },
  referralPrimary: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  referralPrimaryText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  emptyBox: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  emptyTitle: { ...typography.subtitle, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 19 },
  partyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
    minHeight: touchSize,
  },
  partyMark: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: colors.peanutSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  partyBody: { flex: 1, minWidth: 0, gap: 2 },
  partyTitle: { ...typography.small, color: colors.ink, fontWeight: '700' },
  partyMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  codePill: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  friendCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: 2, marginTop: spacing.sm },
  friendRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  friendInput: { flex: 1 },
  applyButton: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  appliedText: { ...typography.micro, color: colors.mintDeep, marginTop: 4 },
  heroCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heroText: { flex: 1, gap: 2 },
  heroTitle: { ...typography.title, color: colors.ink },
  heroMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  codeLarge: { ...typography.title, color: colors.peanutDeep, letterSpacing: 2, flex: 1 },
  codeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  codeButtonPrimary: { backgroundColor: colors.primary },
  codeButtonText: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  codeButtonTextPrimary: { color: colors.onPrimary },
  heroMemo: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  joinButton: {
    marginTop: spacing.xs,
    minHeight: 46,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  membersRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  memberName: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  memberMatch: { ...typography.micro, color: colors.accentDark },
  matchCard: { backgroundColor: colors.mintSoft, borderRadius: radius.lg, padding: spacing.lg, gap: 4 },
  matchHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  matchTitle: { ...typography.subtitle, color: colors.mintDeep },
  matchBadge: {
    ...typography.micro,
    color: colors.mintDeep,
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  matchBody: { ...typography.small, color: colors.mintDeep, lineHeight: 19 },
  matchShare: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.xs, minHeight: 32 },
  matchShareText: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  addPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  addPillText: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  picker: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.sm,
    gap: 2,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 10,
    borderRadius: radius.md,
    minHeight: touchSize,
  },
  pickerName: { ...typography.small, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  pickerMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', flex: 1 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  itemVoted: { backgroundColor: colors.peanutSoft, ...shadow.card },
  rank: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankTop: { backgroundColor: colors.primary },
  rankText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  rankTextTop: { color: colors.onPrimary },
  itemBody: { flex: 1, minWidth: 0, gap: 1 },
  itemName: { ...typography.small, color: colors.ink, fontWeight: '700' },
  itemMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  itemNote: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 16 },
  voteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 40,
    minWidth: 56,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  voteButtonOn: { backgroundColor: colors.coralSoft },
  voteCount: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  voteCountOn: { color: colors.coral },
  routeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  routeText: { ...typography.subtitle, color: colors.ink, fontWeight: '700' },
  planCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: 4 },
  planTitle: { ...typography.subtitle, color: colors.ink, marginBottom: 2 },
  planStop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 32 },
  planOrder: { ...typography.small, width: 20 },
  planName: { ...typography.small, color: colors.ink, flex: 1 },
  planLeg: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  planHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', marginTop: 4 },
});
