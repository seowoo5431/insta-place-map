import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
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
  PlacePhoto,
  ReferralSummary,
  RoutePlan,
} from '../api/types';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { PressableScale } from '../components/PressableScale';
import { FadeView } from '../components/FadeView';
import { DateRangeCalendar } from '../components/DateRangeCalendar';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionPreference } from '../hooks/useMotionPreference';
import { loadClipboardWriter } from '../services/clipboardNative';
import { hapticLight } from '../services/haptics';
import { writeClipboard } from '../utils/clipboard';
import {
  PARTY_THEME_OPTIONS,
  matchLabel,
  overlapLabel,
  partySummaryText,
  partyThemeBadge,
  rankBadge,
  rankMedal,
  referralShareText,
  type PartyTheme,
} from '../utils/party';
import { formatPartyDateRange, todayKey } from '../utils/calendar';
import { partyBackTarget } from '../utils/partyBack';
import { photoUri } from '../utils/photos';
import { API_BASE_URL } from '../config';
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

  // 만들기: 테마 칩 하나면 바로 만들어 진다(입력 없음).
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [nameEditing, setNameEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [photoViewer, setPhotoViewer] = useState<PlacePhoto | null>(null);
  // 내 파티 목록 테마 필터(전체 = null). 목록이 작아 클라이언트에서 바로 거른다.
  const [themeFilter, setThemeFilter] = useState<string | null>(null);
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

  const items = party?.items ?? [];
  const top = useMemo(() => items.slice(0, 3), [items]);
  const match = party?.match ?? null;
  const overlap = overlapLabel(match?.overlap_count ?? 0);
  const isOwner = Boolean(party?.members.some((member) => member.is_me && member.is_owner));
  const themeBadge = partyThemeBadge(party?.theme);

  // 내 파티 목록 = 추억 보관함. 테마 필터를 먼저 적용하고, 아직 만나는 날이 지나지 않았거나
  // 날짜가 없는 파티는 '예정', 만나는 날(기간이면 끝나는 날)이 지난 파티는 '지난 파티'로 나눈다.
  const filteredParties = useMemo(
    () => (themeFilter ? parties.filter((row) => row.theme === themeFilter) : parties),
    [parties, themeFilter],
  );
  const { upcoming, past } = useMemo(() => {
    const today = todayKey();
    const upcomingList: PartySummary[] = [];
    const pastList: PartySummary[] = [];
    for (const row of filteredParties) {
      const lastDay = (row.end_date ?? row.meet_date ?? '').slice(0, 10);
      if (lastDay && lastDay < today) pastList.push(row);
      else upcomingList.push(row);
    }
    return { upcoming: upcomingList, past: pastList };
  }, [filteredParties]);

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

  /**
   * 기기 뒤로가기: 화면 안에서 열린 것을 **한 단계씩** 닫는다.
   * (달력 → 이름 편집 → 후보 패널 → 동선 카드 → 파티 상세→목록 → 파티 화면 닫기)
   * 예전엔 상세에서도 파티 화면을 통째로 닫아 한 단계를 건너뛰었다.
   */
  useAndroidBack(() => {
    const target = partyBackTarget({
      calendarOpen,
      nameEditing,
      pickerOpen,
      hasPlan: Boolean(plan),
      detail: view.kind === 'detail',
    });
    if (target === 'calendar') setCalendarOpen(false);
    else if (target === 'name') setNameEditing(false);
    else if (target === 'picker') setPickerOpen(false);
    else if (target === 'plan') setPlan(null);
    else if (target === 'list') backToList();
    else onClose();
    return true;
  });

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

  const create = useCallback(
    async (theme: PartyTheme) => {
      setBusy(`create:${theme}`);
      setNotice(null);
      try {
        // 테마 하나면 충분하다. 이름은 서버가 `데이트 파티`처럼 자동으로 붙인다.
        const created = await api.createParty({ theme });
        setParty(created);
        setPlan(null);
        setView({ kind: 'detail', code: created.invite_code });
        setNotice(`'${created.title}'가 열렸어요! 초대 코드를 친구에게 보내 보세요.`);
        // 여행은 기간이 중요하니 달력을 바로 띄워 시작일·끝나는 날을 고르게 한다.
        if (theme === '여행') setCalendarOpen(true);
        hapticLight('success');
        onChanged?.();
        void loadList();
      } catch (err) {
        setNotice(toUserMessage(err));
      } finally {
        setBusy(null);
      }
    },
    [api, loadList, onChanged],
  );

  const saveName = useCallback(async () => {
    if (!party) return;
    const next = nameDraft.trim();
    if (!next) {
      setNotice('파티 이름을 비울 수는 없어요.');
      return;
    }
    setBusy('rename');
    try {
      const updated = await api.updateParty(party.invite_code, { title: next });
      setParty(updated);
      setNameEditing(false);
      setNotice('파티 이름을 바꿨어요.');
      hapticLight('success');
      void loadList();
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setBusy(null);
    }
  }, [api, loadList, nameDraft, party]);

  const saveDates = useCallback(
    async (range: { start: string | null; end: string | null }) => {
      if (!party) return;
      setCalendarOpen(false);
      setBusy('dates');
      try {
        const updated = await api.updateParty(party.invite_code, {
          meet_date: range.start,
          end_date: range.end,
        });
        setParty(updated);
        setNotice(
          range.start
            ? `만나는 날을 ${formatPartyDateRange(range.start, range.end)}로 정했어요.`
            : '만나는 날을 비웠어요.',
        );
        hapticLight('success');
        void loadList();
      } catch (err) {
        setNotice(toUserMessage(err));
      } finally {
        setBusy(null);
      }
    },
    [api, loadList, party],
  );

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
          <Text style={styles.subtitle}>
            {view.kind === 'detail' ? '같이 갈 땅에 콩 찍고, 투표로 정해요' : '테마를 고르면 바로 파티가 열려요'}
          </Text>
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
              <Text style={styles.cardTitle}>파티 만들기</Text>
              <Text style={styles.cardHint}>테마 하나만 고르면 돼요. 이름·만나는 날은 나중에 바꿔요.</Text>
              <View style={styles.themeRow}>
                {PARTY_THEME_OPTIONS.map((option) => {
                  const creating = busy === `create:${option.value}`;
                  return (
                    <PressableScale
                      key={option.value}
                      accessibilityRole="button"
                      accessibilityLabel={`${option.value} 테마로 파티 만들기`}
                      accessibilityState={{ busy: creating, disabled: busy !== null }}
                      disabled={busy !== null}
                      onPress={() => void create(option.value)}
                      style={[styles.themeChip, busy !== null ? styles.inactive : null]}
                    >
                      {creating ? (
                        <ActivityIndicator size="small" color={colors.ink} />
                      ) : (
                        <>
                          <Text style={styles.themeEmoji}>{option.emoji}</Text>
                          <Text style={styles.themeLabel}>{option.value}</Text>
                        </>
                      )}
                    </PressableScale>
                  );
                })}
              </View>
            </View>

            {referral ? <ReferralCard referral={referral} onCopy={copy} onShare={share} /> : null}

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
              accessibilityLabel="파티 테마 필터"
            >
              {[{ value: null, emoji: '🥜', label: '전체' }, ...PARTY_THEME_OPTIONS.map((option) => ({ value: option.value as string | null, emoji: option.emoji, label: option.value }))].map(
                (chip) => {
                  const active = themeFilter === chip.value;
                  return (
                    <Pressable
                      key={chip.value ?? 'all'}
                      accessibilityRole="button"
                      accessibilityLabel={`${chip.label} 파티만 보기`}
                      accessibilityState={{ selected: active }}
                      onPress={() => setThemeFilter(chip.value)}
                      style={[styles.filterChip, active ? styles.filterChipOn : null]}
                    >
                      <Text style={[styles.filterText, active ? styles.filterTextOn : null]}>
                        {chip.emoji} {chip.label}
                      </Text>
                    </Pressable>
                  );
                },
              )}
            </ScrollView>

            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>예정 파티</Text>
              {loading ? <ActivityIndicator color={colors.accent} /> : null}
            </View>
            {filteredParties.length === 0 && !loading ? (
              <View style={styles.emptyBox}>
                <PeanutCharacter state="idle" size={56} animated={motion.animated} />
                <Text style={styles.emptyTitle}>
                  {themeFilter ? `${themeFilter} 파티가 아직 없어요` : '아직 만든 파티가 없어요'}
                </Text>
                <Text style={styles.emptyBody}>위에서 테마를 하나 골라 바로 만들어 보세요.</Text>
              </View>
            ) : null}
            {filteredParties.length > 0 && upcoming.length === 0 ? (
              <Text style={styles.sectionEmpty}>예정된 파티가 없어요.</Text>
            ) : null}
            {upcoming.map((row) => (
              <PartyListRow
                key={row.id}
                row={row}
                baseUrl={API_BASE_URL}
                onOpen={() => openParty(row.invite_code)}
              />
            ))}

            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>지난 파티</Text>
            </View>
            {past.length === 0 ? (
              <Text style={styles.sectionEmpty}>만나는 날이 지나면 여기에 추억이 쌓여요.</Text>
            ) : (
              past.map((row) => (
                <PartyListRow
                  key={row.id}
                  row={row}
                  baseUrl={API_BASE_URL}
                  onOpen={() => openParty(row.invite_code)}
                />
              ))
            )}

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
                  {themeBadge ? <Text style={styles.heroBadge}>{themeBadge}</Text> : null}
                  {nameEditing ? (
                    <View style={styles.nameEditRow}>
                      <TextInput
                        value={nameDraft}
                        onChangeText={setNameDraft}
                        maxLength={60}
                        autoFocus
                        style={styles.nameInput}
                        accessibilityLabel="파티 이름 입력"
                        returnKeyType="done"
                        onSubmitEditing={() => void saveName()}
                      />
                      <PressableScale
                        accessibilityRole="button"
                        accessibilityLabel="파티 이름 저장"
                        accessibilityState={{ busy: busy === 'rename' }}
                        onPress={() => void saveName()}
                        style={styles.saveChip}
                      >
                        {busy === 'rename' ? (
                          <ActivityIndicator size="small" color={colors.onPrimary} />
                        ) : (
                          <Text style={styles.saveChipText}>저장</Text>
                        )}
                      </PressableScale>
                    </View>
                  ) : (
                    <Pressable
                      accessibilityRole={isOwner ? 'button' : undefined}
                      accessibilityLabel={isOwner ? '파티 이름 바꾸기' : undefined}
                      disabled={!isOwner}
                      onPress={() => {
                        setNameDraft(party.title);
                        setNameEditing(true);
                      }}
                      style={styles.titleTap}
                    >
                      <Text style={styles.heroTitle} numberOfLines={1}>
                        {party.title}
                      </Text>
                      {isOwner ? <Ionicons name="pencil" size={13} color={colors.inkFaint} /> : null}
                    </Pressable>
                  )}
                  <Text style={styles.heroMeta}>
                    {[`${party.member_count}명`, `${party.place_count}곳`].join(' · ')}
                  </Text>
                </View>
                <PeanutCharacter state="idle" size={44} animated={motion.animated} />
              </View>

              <Pressable
                accessibilityRole={isOwner ? 'button' : undefined}
                accessibilityLabel={isOwner ? '만나는 날 고르기' : '만나는 날'}
                disabled={!isOwner || busy === 'dates'}
                onPress={() => setCalendarOpen(true)}
                style={styles.dateRow}
              >
                <Ionicons name="calendar-outline" size={16} color={colors.accentDark} />
                <Text style={styles.dateLabel}>만나는 날</Text>
                <Text
                  style={[styles.dateValue, party.meet_date ? null : styles.datePlaceholder]}
                  numberOfLines={1}
                >
                  {party.meet_date
                    ? formatPartyDateRange(party.meet_date, party.end_date)
                    : isOwner
                      ? '정하기'
                      : '아직 없어요'}
                </Text>
                {isOwner ? (
                  <Text style={styles.dateEdit}>{party.meet_date ? '바꾸기' : '고르기'}</Text>
                ) : null}
              </Pressable>
              {party.theme === '여행' ? (
                <Text style={styles.tripHint}>여행은 시작일과 끝나는 날을 함께 정할 수 있어요.</Text>
              ) : null}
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

            <View style={styles.memoryCard}>
              <View style={styles.memoryHead}>
                <Text style={styles.cardTitle}>우리 추억</Text>
                <Text style={styles.memoryMeta}>
                  {party.member_count}명 · 사진 {party.photo_count}장
                </Text>
              </View>
              {party.top_place ? (
                <Text style={styles.memoryTop} numberOfLines={1}>
                  득표 1등 · {party.top_place.name}
                </Text>
              ) : null}
              {party.photos.length > 0 ? (
                <View style={styles.photoGrid}>
                  {party.photos.slice(0, 6).map((photo) => (
                    <Pressable
                      key={photo.id}
                      accessibilityRole="button"
                      accessibilityLabel="파티 사진 크게 보기"
                      onPress={() => setPhotoViewer(photo)}
                      style={styles.photoCell}
                    >
                      <Image source={{ uri: photoUri(API_BASE_URL, photo) }} style={styles.photoImage} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text style={styles.cardHint}>핀에 사진을 붙이면 여기 모여요</Text>
              )}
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
                <View style={styles.planHead}>
                  <Text style={styles.planTitle}>
                    {plan.total.stop_count}곳 · {plan.total.distance_label} · {plan.total.duration_min}분
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="동선 결과 닫기"
                    hitSlop={10}
                    onPress={() => setPlan(null)}
                    style={styles.planClose}
                  >
                    <Ionicons name="close" size={18} color={colors.inkSoft} />
                  </Pressable>
                </View>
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

      <DateRangeCalendar
        visible={calendarOpen}
        initialStart={party?.meet_date ?? null}
        initialEnd={party?.end_date ?? null}
        theme={party?.theme ?? null}
        onClose={() => setCalendarOpen(false)}
        onConfirm={(range) => void saveDates(range)}
      />

      <Modal visible={photoViewer !== null} transparent animationType="fade" onRequestClose={() => setPhotoViewer(null)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="사진 닫기"
          style={styles.photoBackdrop}
          onPress={() => setPhotoViewer(null)}
        >
          {photoViewer ? (
            <Image
              source={{ uri: photoUri(API_BASE_URL, photoViewer) }}
              style={styles.photoFull}
              resizeMode="contain"
            />
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}

/** 파티 목록 한 줄(추억 보관함): 대표 사진·테마·이름·기간·인원·장소·투표 1등. */
function PartyListRow({
  row,
  baseUrl,
  onOpen,
}: {
  row: PartySummary;
  baseUrl: string;
  onOpen: () => void;
}) {
  const dateText = formatPartyDateRange(row.meet_date, row.end_date);
  const badge = partyThemeBadge(row.theme);
  const meta = [dateText, `${row.member_count}명`, `${row.place_count}곳`].filter(Boolean).join(' · ');
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${row.title} 파티 열기`}
      onPress={onOpen}
      style={styles.partyRow}
    >
      {row.cover_photo ? (
        <Image
          source={{ uri: photoUri(baseUrl, row.cover_photo) }}
          style={styles.partyThumb}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View style={styles.partyMark}>
          <Ionicons name="people" size={16} color={colors.accentDark} />
        </View>
      )}
      <View style={styles.partyBody}>
        {badge ? <Text style={styles.partyBadge}>{badge}</Text> : null}
        <Text style={styles.partyTitle} numberOfLines={1}>
          {row.title}
        </Text>
        <Text style={styles.partyMeta} numberOfLines={1}>
          {meta}
        </Text>
        {row.top_place ? (
          <Text style={styles.partyTop} numberOfLines={1}>
            투표 1등 · {row.top_place.name}
          </Text>
        ) : null}
      </View>
      <View style={styles.partyEnd}>
        <Text style={styles.codePill}>{row.invite_code}</Text>
        {row.photo_count > 0 ? <Text style={styles.photoCount}>사진 {row.photo_count}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
    </PressableScale>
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
  themeRow: { flexDirection: 'row', gap: 4, marginTop: spacing.sm },
  themeChip: {
    flex: 1,
    minHeight: 54,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  themeEmoji: { fontSize: 16 },
  themeLabel: { fontSize: 11, fontWeight: '600', color: colors.ink },
  themeValue: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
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
  sectionEmpty: { ...typography.small, color: colors.inkFaint, paddingVertical: spacing.sm },
  filterRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  filterChip: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipOn: { backgroundColor: colors.primary },
  filterText: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  filterTextOn: { color: colors.onPrimary },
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
  partyThumb: { width: 52, height: 52, borderRadius: 14, backgroundColor: colors.surfaceWarm },
  partyBadge: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  partyTop: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  partyEnd: { alignItems: 'flex-end', gap: 3 },
  photoCount: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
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
  heroTitle: { ...typography.title, color: colors.ink, flexShrink: 1 },
  heroBadge: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  titleTap: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 30 },
  nameEditRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nameInput: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  saveChip: {
    minHeight: 40,
    minWidth: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveChipText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touchSize,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  dateLabel: { ...typography.micro, color: colors.inkSoft, fontWeight: '600' },
  dateValue: { ...typography.small, color: colors.ink, fontWeight: '600', flex: 1 },
  datePlaceholder: { color: colors.inkFaint, fontWeight: '400' },
  dateEdit: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  tripHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  memoryCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  memoryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  memoryMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  memoryTop: { ...typography.small, color: colors.accentDark, fontWeight: '600' },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  photoCell: { width: '31%', aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surfaceWarm },
  photoImage: { width: '100%', height: '100%' },
  photoBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.88)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  photoFull: { width: '100%', height: '80%' },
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
  planHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  planClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -8 },
  planCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: 4 },
  planTitle: { ...typography.subtitle, color: colors.ink, marginBottom: 2 },
  planStop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 32 },
  planOrder: { ...typography.small, width: 20 },
  planName: { ...typography.small, color: colors.ink, flex: 1 },
  planLeg: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  planHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', marginTop: 4 },
});
