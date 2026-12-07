import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type {
  PartyDetail,
  PartyItem,
  PartyMember,
  PartySummary,
  Place,
  PlacePhoto,
  ReferralSummary,
  RoutePlan,
} from '../api/types';
import { PressableScale } from '../components/PressableScale';
import { liveActivityMessage, partyActivityPlan, startLiveActivity } from '../services/liveActivity';
import { SegmentedControl } from '../components/SegmentedControl';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { FadeView } from '../components/FadeView';
import { DateRangeCalendar } from '../components/DateRangeCalendar';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { loadClipboardWriter } from '../services/clipboardNative';
import { hapticLight } from '../services/haptics';
import { writeClipboard } from '../utils/clipboard';
import {
  PARTY_POLL_INTERVAL_MS,
  PARTY_THEME_OPTIONS,
  matchBarText,
  partyChangeNotice,
  partyWatchState,
  type PartyWatchState,
  partySummaryText,
  partyTabLabels,
  partyThemeBadge,
  partyThemeEmoji,
  parseCodeInput,
  rankMedal,
  splitPartyRows,
  type PartyDetailTab,
  type PartyTheme,
} from '../utils/party';
import { formatPartyDateRange, todayKey } from '../utils/calendar';
import { partyBackTarget } from '../utils/partyBack';
import { PHOTO_CARD_WIDTH, PHOTO_THUMB_WIDTH, photoUri } from '../utils/photos';
import { API_BASE_URL } from '../config';
import { radius, shadow, spacing, touchSize, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface PartyScreenProps {
  api: ApiClient;
  /** 초대 링크·코드로 들어왔을 때 바로 열 파티. */
  initialCode?: string | null;
  /** 비로그인 열람자 구분용 기기 키(지금은 참여 뒤에만 투표). */
  viewerKey?: string | null;
  active?: boolean;
  onClose: () => void;
  /** 파티에 후보를 올리거나 투표해 내 지도 화면도 새로 고칠 때. */
  onChanged?: () => void;
}

type View_ = { kind: 'list' } | { kind: 'detail'; code: string };

/**
 * 파티(모임) 공동 지도 · 투표 · 취향 매칭 화면 — Apple Invites / Partiful 기준으로 단순화.
 *
 * - 목록: 제목 + `+ 새 파티` 하나. 코드 입력은 작은 버튼 뒤 시트로 접어 두고, 내 파티
 *   카드가 첫 화면의 주인공이 된다. 추천코드는 맨 아래 한 줄(계정 화면에도 있다).
 * - 새 파티: 바텀 시트에 2×3 큰 테마 카드. **한 번 탭 = 즉시 생성**(여행이면 달력 자동).
 * - 상세: 컴팩트 히어로(테마·이름·만나는 날·초대 코드+공유) → 취향 한 줄 바 →
 *   iOS 세그먼트 3탭(`후보` · `추억` · `동선`). 스크롤 지옥 대신 한 번에 한 면만 본다.
 */
export function PartyScreen({ api, initialCode = null, viewerKey = null, active = true, onClose, onChanged }: PartyScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  // Android 15+ edge-to-edge 는 adjustResize 를 무시해 키보드가 화면을 밀어 올리지 않는다.
  // 그래서 시트·고정 버튼이 가려지지 않게 키보드 높이만큼 아래를 비운다(4차 점검 #1).
  const keyboardHeight = useKeyboardHeight();
  const keyboardPad = Platform.OS === 'android' ? keyboardHeight : 0;
  const motion = useMotionSettings();

  const [view, setView] = useState<View_>(initialCode ? { kind: 'detail', code: initialCode } : { kind: 'list' });
  // 이미 처리한 초대 코드는 로컬 뒤로가기로 목록에 돌아와도 다시 열지 않는다.
  const lastInitialCode = useRef(initialCode);
  const [parties, setParties] = useState<PartySummary[]>([]);
  const [party, setParty] = useState<PartyDetail | null>(null);
  const [referral, setReferral] = useState<ReferralSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 당겨서 새로고침(#12): 목록·상세 모두 같은 동작. 처음 불러오기(스켈레톤)와 구분한다.
  const [refreshing, setRefreshing] = useState(false);

  // 상세: 세그먼트 탭 + 안에서 열리는 것들.
  const [tab, setTab] = useState<PartyDetailTab>('candidates');
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [nameEditing, setNameEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [photoViewer, setPhotoViewer] = useState<PlacePhoto | null>(null);
  // 새 파티 시트(2×3 테마 카드) · 코드 입력 시트(초대 코드/친구 추천코드 한 칸).
  const [createOpen, setCreateOpen] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState('');
  // 내 파티 목록 테마 필터(전체 = null). 목록이 작아 클라이언트에서 바로 거른다.
  const [themeFilter, setThemeFilter] = useState<string | null>(null);
  // 후보 올리기: 내 땅콩 목록
  const [pickerOpen, setPickerOpen] = useState(false);
  const [myPlaces, setMyPlaces] = useState<Place[] | null>(null);
  // 동선
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  // 실시간 갱신(#23): 열려 있는 동안 30초마다 비교할 지문.
  const watchRef = useRef<PartyWatchState | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const [list, mine] = await Promise.all([api.listParties(), api.referralMe().catch(() => null)]);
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
        watchRef.current = partyWatchState(detail);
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

  /** 친구가 후보를 올리거나 투표하면 30초 안에 이 화면이 스스로 바뀐다(#23). */
  useEffect(() => {
    if (!active || view.kind !== 'detail') return undefined;
    const code = view.code;
    const timer = setInterval(() => {
      void api
        .getParty(code, { viewerKey })
        .then((detail) => {
          const next = partyWatchState(detail);
          const message = partyChangeNotice(watchRef.current, next);
          watchRef.current = next;
          setParty(detail);
          if (message) {
            setNotice(message);
            hapticLight('select');
          }
        })
        .catch(() => undefined);
    }, PARTY_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, api, view, viewerKey]);

  /** 약속을 캘린더에 추가(#24): 서버 .ics 주소를 브라우저로 연다(네이티브 모듈 없음). */
  const addToCalendar = useCallback(async () => {
    if (!party) return;
    if (!/^\d{4}-\d{2}-\d{2}/.test(party.meet_date ?? '')) {
      const owner = party.members.some((member) => member.is_me && member.is_owner);
      if (owner) setCalendarOpen(true);
      else setNotice('만나는 날이 정해지면 캘린더에 추가할 수 있어요.');
      return;
    }
    try {
      // 멤버에게만 발급된 서명 주소를 우선 쓴다(브라우저에는 로그인 헤더가 없다).
      await Linking.openURL(party.calendar_url || api.partyCalendarUrl(party.invite_code));
      setNotice('캘린더 앱에서 추가를 확인해 주세요.');
    } catch {
      setNotice('캘린더를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    }
  }, [api, party]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (view.kind === 'detail') await loadParty(view.code);
      else await loadList();
    } finally {
      setRefreshing(false);
    }
  }, [loadList, loadParty, view]);

  const items = party?.items ?? [];
  const match = party?.match ?? null;
  const isOwner = Boolean(party?.members.some((member) => member.is_me && member.is_owner));
  const themeBadge = partyThemeBadge(party?.theme);
  const photoCount = party?.photos.length ?? 0;

  const filteredParties = useMemo(
    () => (themeFilter ? parties.filter((row) => row.theme === themeFilter) : parties),
    [parties, themeFilter],
  );
  const { upcoming, past } = useMemo(() => splitPartyRows(filteredParties, todayKey()), [filteredParties]);
  const tabOptions = useMemo(
    () => partyTabLabels({ candidates: items.length, photos: photoCount }),
    [items.length, photoCount],
  );

  const openParty = useCallback((code: string) => {
    setParty(null);
    setPlan(null);
    setTab('candidates');
    setNotice(null);
    setPickerOpen(false);
    setView({ kind: 'detail', code });
  }, []);

  const backToList = useCallback(() => {
    setView({ kind: 'list' });
    setParty(null);
    setPlan(null);
    setPickerOpen(false);
    setTab('candidates');
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (initialCode && initialCode !== lastInitialCode.current) openParty(initialCode);
    lastInitialCode.current = initialCode;
  }, [initialCode, openParty]);

  /** 기기 뒤로가기: 화면 안에서 열린 것을 한 단계씩 닫는다(`partyBackTarget`). */
  useAndroidBack(() => {
    const target = partyBackTarget({
      photoViewerOpen: Boolean(photoViewer),
      calendarOpen,
      createOpen,
      codeOpen,
      nameEditing,
      pickerOpen,
      hasPlan: Boolean(plan),
      tab,
      detail: view.kind === 'detail',
    });
    if (target === 'photo') setPhotoViewer(null);
    else if (target === 'calendar') setCalendarOpen(false);
    else if (target === 'create') setCreateOpen(false);
    else if (target === 'code') setCodeOpen(false);
    else if (target === 'name') setNameEditing(false);
    else if (target === 'picker') setPickerOpen(false);
    else if (target === 'plan') setPlan(null);
    else if (target === 'tab') setTab('candidates');
    else if (target === 'list') backToList();
    else onClose();
    return true;
  }, active);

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
        setTab('candidates');
        setView({ kind: 'detail', code: created.invite_code });
        setCreateOpen(false);
        setNotice(`'${created.title}'가 열렸어요. 초대 코드를 친구에게 보내 보세요.`);
        // 여행은 기간이 중요하니 바로 달력을 띄워 시작일·끝나는 날을 고르게 한다.
        // (시트는 네이티브 Modal 이 아니라 화면 안 오버레이라, 닫히는 애니메이션과 겹치지 않는다.)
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
      setBusy('dates');
      try {
        const updated = await api.updateParty(party.invite_code, {
          meet_date: range.start,
          end_date: range.end,
        });
        setParty(updated);
        setCalendarOpen(false);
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


  /** 파티에서 나가기·삭제·후보 빼기·멤버 내보내기(2차 점검 F1). */
  const leaveParty = useCallback(() => {
    if (!party) return;
    Alert.alert('파티에서 나갈까요?', '초대 코드를 다시 받으면 언제든 들어올 수 있어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '나가기',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy('leave');
            try {
              await api.leaveParty(party.invite_code);
              setNotice('파티에서 나왔어요.');
              hapticLight('success');
              onChanged?.();
              setView({ kind: 'list' });
              await loadList();
            } catch (err) {
              setNotice(toUserMessage(err));
            } finally {
              setBusy(null);
            }
          })();
        },
      },
    ]);
  }, [api, loadList, onChanged, party]);

  const deleteParty = useCallback(() => {
    if (!party) return;
    Alert.alert('파티를 삭제할까요?', '후보·투표·멤버가 모두 지워지고 되돌릴 수 없어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy('delete');
            try {
              await api.deleteParty(party.invite_code);
              setNotice('파티를 삭제했어요.');
              hapticLight('success');
              onChanged?.();
              setView({ kind: 'list' });
              await loadList();
            } catch (err) {
              setNotice(toUserMessage(err));
            } finally {
              setBusy(null);
            }
          })();
        },
      },
    ]);
  }, [api, loadList, onChanged, party]);

  const kickMember = useCallback(
    (member: PartyMember) => {
      if (!party) return;
      Alert.alert(`${member.name} 님을 내보낼까요?`, '그 사람의 후보 투표도 함께 지워져요.', [
        { text: '취소', style: 'cancel' },
        {
          text: '내보내기',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(`kick:${member.member_id}`);
              try {
                await api.kickPartyMember(party.invite_code, member.member_id);
                setNotice(`${member.name} 님을 내보냈어요.`);
                hapticLight('success');
                await loadParty(party.invite_code);
              } catch (err) {
                setNotice(toUserMessage(err));
              } finally {
                setBusy(null);
              }
            })();
          },
        },
      ]);
    },
    [api, loadParty, party],
  );

  const removeItem = useCallback(
    (item: PartyItem) => {
      if (!party) return;
      Alert.alert(`'${item.name}' 후보를 뺄까요?`, '이 후보에 들어 있던 투표도 함께 지워져요.', [
        { text: '취소', style: 'cancel' },
        {
          text: '빼기',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(`remove:${item.id}`);
              try {
                await api.removePartyPlace(party.invite_code, item.id);
                setNotice('후보를 뺐어요.');
                hapticLight('success');
                await loadParty(party.invite_code);
              } catch (err) {
                setNotice(toUserMessage(err));
              } finally {
                setBusy(null);
              }
            })();
          },
        },
      ]);
    },
    [api, loadParty, party],
  );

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

  /** `코드 입력` 한 칸: 6자 초대 코드면 파티 열기, `PN-` 친구 코드면 추천 적용. */
  const submitCode = useCallback(async () => {
    const parsed = parseCodeInput(codeDraft);
    if (!parsed) {
      setNotice('초대 코드 6자나 PN-로 시작하는 친구 코드를 넣어 주세요.');
      return;
    }
    if (parsed.kind === 'party') {
      setCodeOpen(false);
      setCodeDraft('');
      openParty(parsed.code);
      return;
    }
    setBusy('referral');
    setNotice(null);
    try {
      const result = await api.applyReferral(parsed.code);
      setReferral(result);
      setCodeDraft('');
      setCodeOpen(false);
      setNotice(result.message);
      hapticLight('success');
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setBusy(null);
    }
  }, [api, codeDraft, openParty]);

  const summaryText = party
    ? partySummaryText({
        title: party.title,
        invite_code: party.invite_code,
        top: items.map((item) => ({ name: item.name, vote_count: item.vote_count, rank: item.rank })),
        matchPercent: match?.match_percent ?? null,
      })
    : '';

  const filterChips = [
    { value: null as string | null, emoji: '🥜', label: '전체' },
    ...PARTY_THEME_OPTIONS.map((option) => ({ value: option.value as string | null, emoji: option.emoji, label: option.value })),
  ];

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view.kind === 'detail' ? '파티 목록으로' : '파티 닫기'}
          hitSlop={6}
          onPress={view.kind === 'detail' ? backToList : onClose}
          style={styles.back}
        >
          <Ionicons name={view.kind === 'detail' ? 'chevron-back' : 'close'} size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.headerTitle} kind="display" numberOfLines={1}>
          {view.kind === 'detail' ? party?.title ?? '파티' : '파티'}
        </Text>
        {view.kind === 'list' ? (
          <View style={styles.headerActions}>
            {/* 헤더 버튼은 모션 없이 즉시 반응하는 일반 Pressable — 어디를 눌러도 44px 안에서 먹는다. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="초대 코드·친구 코드 입력"
              hitSlop={8}
              onPress={() => {
                setNotice(null);
                setCodeOpen(true);
              }}
              style={({ pressed }) => [styles.codeButton, pressed ? styles.buttonPressed : null]}
            >
              <Ionicons name="key-outline" size={14} color={colors.inkSoft} />
              <Text style={styles.codeButtonText}>코드 입력</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="새 파티 만들기"
              hitSlop={8}
              onPress={() => {
                setNotice(null);
                setCreateOpen(true);
              }}
              style={({ pressed }) => [styles.newButton, pressed ? styles.buttonPressed : null]}
            >
              <Ionicons name="add" size={16} color={colors.onPrimary} />
              <Text style={styles.newButtonText}>새 파티</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.headerActions} />
        )}
      </View>

      {notice ? (
        <FadeView style={styles.notice} rise={4} animated={motion.animated}>
          <Ionicons name="sparkles-outline" size={14} color={colors.accentDark} />
          <Text style={styles.noticeText}>{notice}</Text>
        </FadeView>
      ) : null}
      {error ? (
        <View style={styles.errorWrap}>
          <ErrorNotice
            message={error}
            onRetry={() => (view.kind === 'detail' ? void loadParty(view.code) : void loadList())}
          />
        </View>
      ) : null}

      {view.kind === 'list' ? (
        <ScrollView keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 32 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        >
          {parties.length === 0 && !loading ? (
            <View style={styles.emptyHero}>
              <View style={styles.emptyMark}>
                <Ionicons name="people-outline" size={24} color={colors.inkSoft} accessible={false} />
              </View>
              <Text style={styles.emptyTitle}>아직 만든 파티가 없어요</Text>
              <Text style={styles.emptyBody}>테마를 고르면 초대 코드가 바로 만들어져요.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="첫 파티 만들기"
                hitSlop={8}
                onPress={() => setCreateOpen(true)}
                style={({ pressed }) => [styles.emptyCta, pressed ? styles.buttonPressed : null]}
              >
                <Ionicons name="add" size={17} color={colors.onPrimary} />
                <Text style={styles.emptyCtaText}>첫 파티 만들기</Text>
              </Pressable>
            </View>
          ) : null}

          <ScrollView keyboardShouldPersistTaps="handled"
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            accessibilityLabel="파티 테마 필터"
          >
            {filterChips.map((chip) => {
              const active = themeFilter === chip.value;
              return (
                <Pressable
                  key={chip.value ?? 'all'}
                  accessibilityRole="button"
                  accessibilityLabel={`${chip.label} 파티만 보기`}
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    hapticLight('select');
                    setThemeFilter(chip.value);
                  }}
                  style={[styles.filterChip, active ? styles.filterChipOn : null]}
                >
                  <Text style={[styles.filterText, active ? styles.filterTextOn : null]}>
                    {chip.emoji} {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {loading && parties.length === 0 ? (
            <View style={styles.loadingBox}>
              <ListLoading rows={3} />
            </View>
          ) : null}

          {filteredParties.length === 0 && parties.length > 0 && !loading ? (
            <Text style={styles.sectionEmpty}>
              {themeFilter ? `${themeFilter} 파티가 아직 없어요.` : '아직 만든 파티가 없어요.'}
            </Text>
          ) : null}

          {filteredParties.length > 0 ? (
            <>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>예정 파티</Text>
                <Text style={styles.sectionCount}>{upcoming.length}</Text>
              </View>
              {upcoming.length === 0 ? (
                <Text style={styles.sectionEmpty}>예정된 파티가 없어요.</Text>
              ) : (
                upcoming.map((row) => (
                  <PartyListRow key={row.id} row={row} baseUrl={API_BASE_URL} onOpen={() => openParty(row.invite_code)} />
                ))
              )}

              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>지난 파티</Text>
                <Text style={styles.sectionCount}>{past.length}</Text>
              </View>
              {past.length === 0 ? (
                <Text style={styles.sectionEmpty}>만나는 날이 지나면 여기에 추억이 쌓여요.</Text>
              ) : (
                past.map((row) => (
                  <PartyListRow key={row.id} row={row} baseUrl={API_BASE_URL} onOpen={() => openParty(row.invite_code)} />
                ))
              )}
            </>
          ) : null}

          {referral ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`내 추천코드 ${referral.code} 복사`}
              onPress={() => void copy(referral.code, '추천코드를 복사했어요.')}
              style={styles.referralRow}
            >
              <Ionicons name="gift-outline" size={16} color={colors.accentDark} />
              <Text style={styles.referralRowText} numberOfLines={1}>
                내 추천코드 <Text style={styles.referralRowCode}>{referral.code}</Text>
              </Text>
              <Text style={styles.referralRowAction}>복사</Text>
            </PressableScale>
          ) : null}
        </ScrollView>
      ) : !party ? (
        <View style={styles.emptyHero}>
          {loading ? <ActivityIndicator color={colors.accent} /> : null}
          <Text style={styles.emptyBody}>{loading ? '파티를 불러오는 중' : '파티를 열지 못했어요.'}</Text>
        </View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 40 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        >
          {/* ── 컴팩트 히어로 ───────────────────────────────────────────── */}
          <View style={styles.hero}>
            <View style={styles.heroBadgeRow}>
              {themeBadge ? (
                <View style={styles.heroBadge}>
                  <Text style={styles.heroBadgeText}>{themeBadge}</Text>
                </View>
              ) : (
                <View />
              )}
              <Text style={styles.heroMeta}>
                {party.member_count}명 · {party.place_count}곳
              </Text>
            </View>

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
              <Pressable hitSlop={{ top: 6, bottom: 6 }}
                accessibilityRole={isOwner ? 'button' : undefined}
                accessibilityLabel={isOwner ? '파티 이름 바꾸기' : undefined}
                disabled={!isOwner}
                onPress={() => {
                  setNameDraft(party.title);
                  setNameEditing(true);
                }}
                style={styles.titleTap}
              >
                <Text style={styles.heroTitle} numberOfLines={2}>
                  {party.title}
                </Text>
                {isOwner ? <Ionicons name="pencil" size={14} color={colors.inkFaint} /> : null}
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isOwner ? '만나는 날 고르기' : '만나는 날'}
              disabled={!isOwner || busy === 'dates'}
              onPress={() => setCalendarOpen(true)}
              style={styles.dateRow}
            >
              <Ionicons name="calendar-outline" size={15} color={colors.accentDark} />
              <Text style={[styles.dateText, party.meet_date ? null : styles.datePlaceholder]} numberOfLines={1}>
                {party.meet_date
                  ? formatPartyDateRange(party.meet_date, party.end_date)
                  : isOwner
                    ? '만나는 날 정하기'
                    : '만나는 날이 아직 없어요'}
              </Text>
              {isOwner ? <Text style={styles.dateEdit}>{party.meet_date ? '바꾸기' : '고르기'}</Text> : null}
            </Pressable>

            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="약속을 캘린더에 추가"
              onPress={() => void addToCalendar()}
              style={styles.calendarButton}
            >
              <Ionicons name="calendar-number-outline" size={14} color={colors.mintDeep} />
              <Text style={styles.calendarButtonText}>캘린더에 추가</Text>
            </PressableScale>

            {/* 잠금화면·다이나믹 아일랜드 라이브 활동(#53): 약속 당일 잠금화면에 남긴다. */}
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="약속을 잠금화면에 띄우기"
              onPress={() => {
                void startLiveActivity(partyActivityPlan({
                  title: party.title,
                  meetDate: party.meet_date,
                  memberCount: party.member_count,
                  inviteCode: party.invite_code,
                })).then((result) => setNotice(liveActivityMessage(result)));
              }}
              style={[styles.calendarButton, styles.liveButton]}
            >
              <Ionicons name="phone-portrait-outline" size={14} color={colors.peanutDeep} />
              <Text style={[styles.calendarButtonText, styles.liveButtonText]}>잠금화면에 띄우기</Text>
            </PressableScale>

            <View style={styles.codeRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`초대 코드 ${party.invite_code} 복사`}
                onPress={() => void copy(party.invite_code, '초대 코드를 복사했어요.')}
                style={styles.codeTap}
              >
                <Text style={styles.codeLabel}>초대 코드</Text>
                <Text style={styles.codeValue}>{party.invite_code}</Text>
              </Pressable>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="파티 초대 공유"
                onPress={() => void share(party.share_text ?? party.title, party.title)}
                style={styles.shareButton}
              >
                <Ionicons name="share-social-outline" size={15} color={colors.onPrimary} />
                <Text style={styles.shareButtonText}>공유</Text>
              </PressableScale>
            </View>

                        {party.memo ? <Text style={styles.heroMemo}>{party.memo}</Text> : null}

            {/* 참여자: 만든 사람은 여기서 바로 내보낼 수 있다(2차 점검 F1). */}
            {party.is_member && party.members.length > 0 ? (
              <View style={styles.memberList}>
                {party.members.map((member) => (
                  <View key={member.member_id} style={styles.memberChip}>
                    <Text style={styles.memberName} numberOfLines={1}>
                      {member.name}
                      {member.is_owner ? ' · 만든 사람' : ''}
                      {member.is_me ? ' (나)' : ''}
                    </Text>
                    {isOwner && !member.is_me ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${member.name} 내보내기`}
                        accessibilityState={{ busy: busy === `kick:${member.member_id}` }}
                        hitSlop={8}
                        onPress={() => kickMember(member)}
                      >
                        <Ionicons name="close-circle" size={15} color={colors.inkFaint} />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}

            {/* 나가기·삭제: 초대 코드로 잘못 들어와도 계정을 지우지 않고 정리할 수 있다. */}
            {party.is_member ? (
              <View style={styles.dangerRow}>
                {isOwner ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="파티 삭제"
                    accessibilityState={{ busy: busy === 'delete' }}
                    onPress={deleteParty}
                    style={styles.dangerButton}
                  >
                    <Ionicons name="trash-outline" size={14} color={colors.coral} />
                    <Text style={styles.dangerText}>파티 삭제</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="파티 나가기"
                    accessibilityState={{ busy: busy === 'leave' }}
                    onPress={leaveParty}
                    style={styles.dangerButton}
                  >
                    <Ionicons name="exit-outline" size={14} color={colors.coral} />
                    <Text style={styles.dangerText}>파티 나가기</Text>
                  </Pressable>
                )}
              </View>
            ) : null}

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
                  <Text style={styles.joinText}>1초 만에 참여하기</Text>
                )}
              </PressableScale>
            ) : null}
          </View>

          {/* ── 취향 매칭: 거대한 카드 대신 한 줄 ───────────────────────── */}
          {match ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="취향 요약 공유"
              onPress={() => void share(summaryText, `${party.title} 요약`)}
              style={styles.matchBar}
            >
              <Ionicons name="sparkles" size={14} color={colors.mintDeep} accessible={false} />
              <Text style={styles.matchBarText} numberOfLines={1}>
                {matchBarText(match.match_percent, match.overlap_count)}
              </Text>
              <Ionicons name="share-outline" size={14} color={colors.mintDeep} />
            </PressableScale>
          ) : null}

          {/* ── 세그먼트 3탭 ──────────────────────────────────────────── */}
          <SegmentedControl
            options={tabOptions}
            value={tab}
            onChange={(next) => {
              hapticLight('select');
              setTab(next);
              if (next !== 'route') setPlan(null);
            }}
            accessibilityLabel="파티 보기 방식"
          />

          {tab === 'candidates' ? (
            <View style={styles.pane}>
              {party.is_member ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="내 땅콩에서 후보 올리기"
                  onPress={() => void openPicker()}
                  style={styles.addButton}
                >
                  <Ionicons name={pickerOpen ? 'chevron-up' : 'add'} size={17} color={colors.ink} />
                  <Text style={styles.addButtonText}>{pickerOpen ? '접기' : '내 장소 올리기'}</Text>
                </PressableScale>
              ) : null}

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
                          <Ionicons name="add-circle-outline" size={20} color={colors.inkSoft} />
                        )}
                      </Pressable>
                    ))
                  )}
                </View>
              ) : null}

              {items.length === 0 ? (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyMark}>
                    <Ionicons name="albums-outline" size={22} color={colors.inkSoft} accessible={false} />
                  </View>
                  <Text style={styles.emptyTitle}>아직 후보가 없어요</Text>
                  <Text style={styles.emptyBody}>내 땅콩에서 한 곳을 올려 같이 골라 보세요.</Text>
                </View>
              ) : (
                items.map((item) => (
                  <View key={item.id} style={[styles.item, item.voted_by_me ? styles.itemVoted : null]}>
                    <View style={[styles.rank, item.rank <= 3 ? styles.rankTop : null]}>
                      <Text style={[styles.rankText, item.rank <= 3 ? styles.rankTextTop : null]}>{item.rank}</Text>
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
                    {(isOwner || item.mine) ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${item.name} 후보 빼기`}
                        accessibilityState={{ busy: busy === `remove:${item.id}` }}
                        hitSlop={8}
                        onPress={() => removeItem(item)}
                        style={styles.itemRemove}
                      >
                        <Ionicons name="close" size={15} color={colors.inkFaint} />
                      </Pressable>
                    ) : null}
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
            </View>
          ) : tab === 'memories' ? (
            <View style={styles.pane}>
              {photoCount > 0 ? (
                <View style={styles.photoGrid}>
                  {party.photos.map((photo) => (
                    <Pressable
                      key={photo.id}
                      accessibilityRole="button"
                      accessibilityLabel="파티 사진 크게 보기"
                      onPress={() => setPhotoViewer(photo)}
                      style={styles.photoCell}
                    >
                      <Image source={{ uri: photoUri(API_BASE_URL, photo, { width: PHOTO_CARD_WIDTH }) }} style={styles.photoImage} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyMark}>
                    <Ionicons name="images-outline" size={22} color={colors.inkSoft} accessible={false} />
                  </View>
                  <Text style={styles.emptyTitle}>아직 사진이 없어요</Text>
                  <Text style={styles.emptyBody}>핀에 사진을 붙이면 여기 모여요.</Text>
                </View>
              )}
              {party.top_place ? (
                <Text style={styles.memoryTop} numberOfLines={1}>
                  득표 1등 · {party.top_place.name}
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={styles.pane}>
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
                    <ActivityIndicator size="small" color={colors.onPrimary} />
                  ) : (
                    <>
                      <Ionicons name="git-branch-outline" size={16} color={colors.onPrimary} />
                      <Text style={styles.routeButtonText}>득표 순으로 동선 짜기</Text>
                    </>
                  )}
                </PressableScale>
              ) : (
                <Text style={styles.routeHint}>후보를 올리면 득표 순으로 코스를 짜 드려요.</Text>
              )}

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
                      <Text style={styles.planLeg}>{stop.segment_from_prev.distance_label ?? '출발'}</Text>
                    </View>
                  ))}
                  <Text style={styles.planHint}>직선 거리·평균 속도 기준 어림값이에요.</Text>
                </View>
              ) : null}
            </View>
          )}
        </ScrollView>
      )}

      {/* ── 새 파티: 2×3 큰 테마 카드 바텀 시트 ─────────────────────────── */}
      {/* 네이티브 Modal 대신 화면 안 최상위 오버레이. iOS 에서 Modal 창이 꼬여 터치를 삼키는 일이 없다. */}
      {createOpen ? (
        <View style={styles.sheetRoot}>
          <Pressable
            style={styles.backdrop}
            accessibilityRole="button"
            accessibilityLabel="새 파티 닫기"
            onPress={() => setCreateOpen(false)}
          />
          <FadeView style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg + keyboardPad }]} rise={22} animated={motion.animated}>
            <View style={styles.grabber} />
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>어떤 모임인가요?</Text>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="새 파티 닫기"
                onPress={() => setCreateOpen(false)}
                style={styles.sheetClose}
              >
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </PressableScale>
            </View>
            <Text style={styles.sheetSubtitle}>고르면 바로 초대 코드가 만들어져요</Text>

            <View style={styles.themeGrid}>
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
                    containerStyle={styles.themeCardContainer}
                    style={[styles.themeCard, busy !== null && !creating ? styles.inactive : null]}
                  >
                    {creating ? (
                      <ActivityIndicator size="small" color={colors.ink} />
                    ) : (
                      <>
                        <Text style={styles.themeEmoji} allowFontScaling={false}>{option.emoji}</Text>
                        <Text style={styles.themeLabel}>{option.value}</Text>
                      </>
                    )}
                  </PressableScale>
                );
              })}
            </View>
            {/* 시트가 떠 있는 동안의 실패는 페이지 상단 토스트가 가려지므로 시트 안에도 보여 준다. */}
            {notice ? <Text style={styles.sheetNotice}>{notice}</Text> : null}
            <Text style={styles.sheetHint}>이름과 만나는 날은 만든 뒤에 바꿀 수 있어요.</Text>
          </FadeView>
        </View>
      ) : null}

      {/* ── 코드 입력: 초대 코드 6자 또는 친구 추천코드 ─────────────────── */}
      {codeOpen ? (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.sheetRoot}
        >
          <Pressable
            style={styles.backdrop}
            accessibilityRole="button"
            accessibilityLabel="코드 입력 닫기"
            onPress={() => setCodeOpen(false)}
          />
          <FadeView style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg + keyboardPad }]} rise={16} animated={motion.animated}>
            <View style={styles.grabber} />
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>코드 입력</Text>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="코드 입력 닫기"
                onPress={() => setCodeOpen(false)}
                style={styles.sheetClose}
              >
                <Ionicons name="close" size={20} color={colors.inkSoft} />
              </PressableScale>
            </View>
            <Text style={styles.sheetSubtitle}>친구에게 받은 초대 코드나 추천코드를 넣어 주세요.</Text>
            <TextInput
              value={codeDraft}
              onChangeText={(value) => {
                setCodeDraft(value);
                setNotice(null);
              }}
              placeholder="x52szw 또는 PN-AB3K"
              placeholderTextColor={colors.inkFaint}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={20}
              returnKeyType="go"
              onSubmitEditing={() => void submitCode()}
              style={styles.codeInput}
              accessibilityLabel="초대 코드 또는 친구 추천코드"
            />
            {notice ? <Text style={styles.sheetNotice}>{notice}</Text> : null}
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="코드 확인"
              accessibilityState={{ busy: busy === 'referral', disabled: !codeDraft.trim() || busy !== null }}
              disabled={!codeDraft.trim() || busy !== null}
              onPress={() => void submitCode()}
              style={[styles.submitButton, !codeDraft.trim() || busy !== null ? styles.inactive : null]}
            >
              {busy === 'referral' ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={styles.submitText}>확인</Text>
              )}
            </PressableScale>
          </FadeView>
        </KeyboardAvoidingView>
      ) : null}

      <DateRangeCalendar
        visible={calendarOpen}
        covered={!active}
        initialStart={party?.meet_date ?? null}
        initialEnd={party?.end_date ?? null}
        theme={party?.theme ?? null}
        onClose={() => setCalendarOpen(false)}
        onConfirm={(range) => void saveDates(range)}
      />

      {/* 사진 크게 보기도 화면 안 오버레이로 — Modal 을 하나 더 띄우지 않는다. */}
      {photoViewer ? (
        <View style={styles.photoOverlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="사진 닫기"
            style={styles.photoBackdrop}
            onPress={() => setPhotoViewer(null)}
          >
            <Image
              source={{ uri: photoUri(API_BASE_URL, photoViewer) }}
              style={styles.photoFull}
              resizeMode="contain"
            />
          </Pressable>
        </View>
      ) : null}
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
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dateText = formatPartyDateRange(row.meet_date, row.end_date);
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
          source={{ uri: photoUri(baseUrl, row.cover_photo, { width: PHOTO_THUMB_WIDTH }) }}
          style={styles.partyThumb}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View style={styles.partyMark}>
          <Text style={styles.partyMarkEmoji}>{partyThemeEmoji(row.theme)}</Text>
        </View>
      )}
      <View style={styles.partyBody}>
        <Text style={styles.partyTitle} numberOfLines={1}>
          {row.title}
        </Text>
        <Text style={styles.partyMeta} numberOfLines={1}>
          {meta}
        </Text>
        {row.top_place ? (
          <Text style={styles.partyTop} numberOfLines={1}>
            1등 · {row.top_place.name}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  back: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center', marginLeft: -8 },
  headerTitle: { ...typography.title, color: colors.ink, flexShrink: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  codeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: touchSize,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  codeButtonText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: touchSize,
    paddingHorizontal: 13,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  newButtonText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  /** 누르는 순간의 피드백(일반 Pressable 버튼이 모션 없이도 즉시 반응하게). */
  buttonPressed: { opacity: 0.72 },
  notice: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.peanutSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  noticeText: { ...typography.micro, color: colors.accentDark, flex: 1, lineHeight: 17 },
  errorWrap: { paddingHorizontal: spacing.screen },
  errorBanner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xs,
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
  body: { padding: spacing.lg, gap: spacing.sm },

  // ── 목록 ────────────────────────────────────────────────────────────
  filterRow: { flexDirection: 'row', gap: 6, paddingVertical: 2, paddingRight: spacing.lg },
  filterChip: {
    minHeight: touchSize,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  filterChipOn: { backgroundColor: colors.primary },
  filterText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  filterTextOn: { color: colors.onPrimary, fontWeight: '700' },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    paddingHorizontal: 2,
  },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  sectionCount: { ...typography.micro, color: colors.inkFaint, fontWeight: '600' },
  sectionEmpty: { ...typography.small, color: colors.inkFaint, paddingVertical: spacing.xs, paddingHorizontal: 2 },
  loadingBox: { paddingVertical: spacing.xl, alignItems: 'center' },
  partyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
    minHeight: 76,
  },
  partyMark: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  partyMarkEmoji: { fontSize: 24 },
  partyThumb: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.surfaceWarm },
  partyBody: { flex: 1, minWidth: 0, gap: 1 },
  partyTitle: { ...typography.subtitle, color: colors.ink },
  partyMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  partyTop: { ...typography.micro, color: colors.accentDark, fontWeight: '600' },
  referralRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touchSize,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.peanutSoft,
  },
  referralRowText: { ...typography.micro, color: colors.accentDark, flex: 1, fontWeight: '600' },
  referralRowCode: { ...typography.small, color: colors.peanutDeep, fontWeight: '700', letterSpacing: 0.5 },
  referralRowAction: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },

  // ── 빈 상태 ─────────────────────────────────────────────────────────
  emptyHero: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  emptyMark: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  emptyBox: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  emptyTitle: { ...typography.subtitle, color: colors.ink },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 19 },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: touchSize,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  emptyCtaText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },

  // ── 상세 히어로 ─────────────────────────────────────────────────────
  hero: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  heroBadgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  heroBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  heroBadgeText: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  heroMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  titleTap: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  heroTitle: { ...typography.display, color: colors.ink, flexShrink: 1 },
  nameEditRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nameInput: {
    flex: 1,
    minHeight: touchSize,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  saveChip: {
    minHeight: touchSize,
    minWidth: 56,
    paddingHorizontal: spacing.md,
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
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  dateText: { ...typography.small, color: colors.ink, fontWeight: '600', flex: 1 },
  datePlaceholder: { color: colors.inkFaint, fontWeight: '400' },
  dateEdit: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  codeTap: { flex: 1, minHeight: touchSize, justifyContent: 'center', gap: 1 },
  codeLabel: { ...typography.micro, color: colors.inkFaint, fontWeight: '600' },
  codeValue: { ...typography.title, color: colors.peanutDeep, letterSpacing: 2 },
  shareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: touchSize,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  liveButton: { backgroundColor: colors.peanutSoft },
  liveButtonText: { color: colors.peanutDeep },
  calendarButton: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    backgroundColor: colors.mintSoft, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6, marginTop: 6,
  },
  calendarButtonText: { ...typography.micro, color: colors.mintDeep, fontWeight: '800' },
  shareButtonText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  heroMemo: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  memberList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.surfaceMuted,
  },
  memberName: { ...typography.micro, color: colors.inkSoft, fontWeight: '600', maxWidth: 160 },
  dangerRow: { flexDirection: 'row', marginTop: 10 },
  dangerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.coral,
  },
  dangerText: { ...typography.micro, color: colors.coral, fontWeight: '700' },
  itemRemove: { padding: 6, marginRight: 2 },
  joinButton: {
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },

  matchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touchSize,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.mintSoft,
  },
  matchBarText: { ...typography.small, color: colors.mintDeep, fontWeight: '600', flex: 1 },

  // ── 탭 본문 ─────────────────────────────────────────────────────────
  pane: { gap: spacing.sm, paddingTop: spacing.sm },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  addButtonText: { ...typography.small, color: colors.ink, fontWeight: '700' },
  picker: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.sm, gap: 2 },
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
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  itemVoted: { backgroundColor: colors.peanutSoft },
  rank: {
    width: 28,
    height: 28,
    borderRadius: 14,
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
    minHeight: touchSize,
    minWidth: 58,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  voteButtonOn: { backgroundColor: colors.coralSoft },
  voteCount: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  voteCountOn: { color: colors.coral },
  inactive: { opacity: 0.5 },

  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  photoCell: { width: '31.5%', aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surfaceWarm },
  photoImage: { width: '100%', height: '100%' },
  memoryTop: { ...typography.small, color: colors.accentDark, fontWeight: '600', marginTop: spacing.xs },
  photoBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.9)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  photoFull: { width: '100%', height: '80%' },
  photoOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 60, elevation: 60 },

  routeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  routeButtonText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
  routeHint: { ...typography.small, color: colors.inkFaint, textAlign: 'center', paddingVertical: spacing.md },
  planCard: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: 4 },
  planHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  planTitle: { ...typography.subtitle, color: colors.ink, marginBottom: 2 },
  planClose: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center', marginRight: -8 },
  planStop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 34 },
  // 색을 지정하지 않으면 RN 기본 검정 → 다크 카드에서 사라진다.
  planOrder: { ...typography.small, width: 22, color: colors.inkSoft },
  planName: { ...typography.small, color: colors.ink, flex: 1 },
  planLeg: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  planHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', marginTop: 4 },

  // ── 시트 공통 ───────────────────────────────────────────────────────
  sheetRoot: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', zIndex: 50, elevation: 50 },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.xs,
    ...shadow.floating,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sheetTitle: { ...typography.title, color: colors.ink },
  sheetSubtitle: { ...typography.small, color: colors.inkSoft, marginBottom: spacing.sm },
  sheetClose: {
    width: touchSize,
    height: touchSize,
    borderRadius: touchSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  sheetHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', marginTop: spacing.md },
  sheetNotice: { ...typography.micro, color: colors.danger, lineHeight: 16, marginTop: spacing.sm },

  // 2열 × 3행 큰 테마 카드.
  themeGrid: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  themeCardContainer: { width: '47%', flexGrow: 1 },
  themeCard: {
    minHeight: 96,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  themeEmoji: { fontSize: 30, lineHeight: 36 },
  themeLabel: { ...typography.subtitle, color: colors.ink, fontWeight: '700' },

  codeInput: {
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 17,
    letterSpacing: 1,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  submitButton: {
    minHeight: 50,
    marginTop: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '700' },
});
