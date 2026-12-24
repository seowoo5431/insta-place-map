import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type {
  Category, MapFolder, MapFolderItem, MultiExtractItem, Place, PlacePayload, PlaceSearchItem,
} from '../api/types';
import { Button } from '../components/Button';
import { OperationStatus } from '../components/OperationStatus';
import { CoordinatePreviewMap } from '../components/CoordinatePreviewMap';
import { FadeView, Pop } from '../components/FadeView';
import { PressableScale } from '../components/PressableScale';
import { EvidenceBadge } from '../components/EvidenceBadge';
import { Field } from '../components/Field';
import { PhotoMemoField } from '../components/PhotoMemoField';
import { SourceBadge, sourcePlatformIcon } from '../components/SourceBadge';
import { SourcePostCard } from '../components/SourcePostCard';
import { AISummaryCard } from '../components/AISummaryCard';
import { TagEditor } from '../components/TagEditor';
import { AppImage } from '../components/AppImage';
import { VenuePhoto } from '../components/VenuePhoto';
import { PhotoScrim, PlaceCover, PlaceHeroOverlay, PLACE_HERO_HEIGHT } from '../components/PlaceHero';
import { folderColorValue, layout, radius, spacing, touchSize, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import type { ShareReceiverState } from '../hooks/useShareReceiver';
import type { AnalysisAlertPermission } from '../services/analysisNotificationsNative';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { haptic, hapticLight } from '../services/haptics';
import {
  buildPlacePayload,
  CATEGORIES,
  MAX_TAGS,
  describeShareSource,
  draftFormChanged,
  formValuesFromDraft,
  formValuesForCandidate,
  isNameConfirmed,
  recoverySearchQuery,
  shareLocationReviewMessage,
  isInstagramBlocked,
  INSTAGRAM_BLOCKED_MESSAGE,
  INSTAGRAM_BLOCKED_PLACEHOLDER,
  singleLocatedCandidate,
  needsCaptionForExtract,
  type DraftFormValues,
  type FieldErrors,
} from '../utils/shareInput';
import { createDraftKey, SaveGuard } from '../utils/saveGuard';
import { categoryForSearchItem } from '../utils/placeSearch';
import {
  buildAttachPatch,
  describeDuplicate,
  findDuplicatePlace,
  hasPatchContent,
  placeKeyFromUrl,
  type DuplicateMatch,
} from '../utils/duplicatePlace';
import { attachNotice, decideSave, readCoordinate, undoNotice } from '../utils/saveFlow';
import { displayReviewFields, fieldEvidence, reviewSummary, type EvidenceState } from '../utils/evidence';
import {
  MENU_PLACEHOLDER,
  categoryDetailText,
  editedReviewFields,
  inlineWarningsVisible,
  keepsCategoryDetail,
  menuFieldHint,
  nameSourceSuffix,
  searchNoticeText,
  type SearchNotice,
} from '../utils/copyConsistency20261218';
import { planFeedback } from '../utils/feedback';
import { SAVE_LABELS } from '../utils/savePath';
import { reviewNoteFrom, savePlaceReviewNote } from '../services/placeReviewNotes';
import { summaryToNote } from '../utils/aiSummary';
import { looksLikeMultiPlace, multiPlaceSourceText } from '../utils/multiPlace';
import { batchFailedMessage, batchFolderMessage, batchPartialMessage, folderRetryLabel, pickFailedItems, saveBatchToFolder, type BatchSaveState } from '../utils/saveBatchFolder';
import { confirmAction } from '../utils/confirmAction';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { milestoneForSave, type SaveMilestone } from '../utils/milestones';
import { QUICK_TAGS, toggleQuickTag } from '../utils/tags';
import { PhotoPickError, loadExpoImagePicker, pickPlacePhoto, type PickedPhoto } from '../services/photoPicker';
import { PHOTO_DETAIL_WIDTH, photoUri, primaryPhoto } from '../utils/photos';
import {
  elapsedLabel,
  extractPhase,
} from '../utils/extractStatus';
import {
  coordinateBadgePair,
  coordinateEntryOpen,
  coordinateNeedsAttention,
  coordinateSummary,
} from '../utils/coordinateEntry20261218';
import { visibleWarnings } from '../utils/copyConsistency20261218';
import { readDefaultFolderId, rememberDefaultFolderId, preselectedFolderId } from '../services/shareDefaults';
import { initialMultiSelection, multiCountLabel, splitSameAddressCandidates } from '../utils/multiPlaceCandidates20261218';

export interface ShareConfirmScreenProps {
  api: ApiClient;
  state: ShareReceiverState;
  tagVocabulary: string[];
  onRetryWithCaption: (caption: string) => void;
  onRetry: () => void;
  /** 진행 중인 추출을 끊고 입력은 남긴다. */
  onCancelExtract?: () => void;
  onDismiss: () => void;
  /** 지도에서 보기·기존 기록 보기 — 장소 상세로 이동한다. */
  onSaved: (place: Place) => void;
  /** 저장이 끝났을 때(입력 비우기 등). */
  onSavedCommitted?: (place: Place) => void;
  /** 화면이 이미 받아 둔 내 장소(중복 즉시 안내용, #9). 서버가 최종 판정한다. */
  knownPlaces?: Place[];
  /** 작업의 명시 저장 API. 분석만으로는 절대 호출하지 않는다. */
  onSaveDraft?: (payload: PlacePayload) => Promise<Place>;
  onUndoCommitted?: () => void;
  alertPermission?: AnalysisAlertPermission;
  onEnableAlerts?: () => Promise<unknown>;
  /** 12차 S2: 첫 공유일 때만 맥락과 함께 알림 권한을 묻는다. */
  alertContextPrompt?: boolean;
  onDismissAlertPrompt?: () => void;
  /** "계속 저장하기" — 새 링크를 받는다. */
  onContinue?: () => void;
  /** 지금 보고 있는 계정(기본 폴더·첫 공유 기억을 계정별로 둔다). */
  ownerKey?: string;
  /** 기존 기록에 링크·메모를 추가했거나 저장을 되돌렸을 때 목록 새로고침. */
  onChanged?: () => void;
}

type NoticeTone = 'info' | 'warn' | 'error';

interface Notice {
  text: string;
  tone: NoticeTone;
}

interface CandidateOption {
  key: string;
  name: string;
  region: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  precision: 'exact' | 'approx' | null;
  origin: 'extract' | 'search';
  confidence: number | null;
  category?: Category;
  /** 검색 결과가 알려 준 장소 링크(카카오·네이버 지도). 장소 id 비교에만 쓴다. */
  placeUrl?: string | null;
}

const REVIEW_FIELDS = new Set(['name', 'region', 'address', 'menus', 'coords']);

export function ShareConfirmScreen({
  api,
  state,
  tagVocabulary,
  onRetryWithCaption,
  onRetry,
  onCancelExtract,
  onDismiss,
  onSaved,
  onSavedCommitted,
  knownPlaces,
  onSaveDraft,
  onUndoCommitted,
  alertPermission,
  onEnableAlerts,
  alertContextPrompt = false,
  onDismissAlertPrompt,
  onContinue,
  onChanged,
  ownerKey = 'legacy',
}: ShareConfirmScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  // Android 15+ edge-to-edge 는 adjustResize 를 무시한다. 키보드가 올라오면 하단 고정
  // 저장 버튼이 가려지지 않게 키보드 높이만큼 비운다(4차 점검 #1).
  const keyboardHeight = useKeyboardHeight();
  const keyboardPad = Platform.OS === 'android' ? keyboardHeight : 0;
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const gutter = screenWidth < layout.narrowWidth ? spacing.md : spacing.screen;
  const shortScreen = screenHeight < layout.shortHeight;
  const motion = useMotionSettings();
  const failed = state.needsCaption || state.stage === 'error';
  const reviewMessage = shareLocationReviewMessage(state.extract, failed, state.stage === 'error' ? state.message : null);
  // 인스타가 로그인 벽·비공개·삭제로 본문을 막은 글(2026-12-13). 이때는 무엇을 못 읽었는지와
  // "가게 이름만 넣으면 담아 준다"는 다음 행동을 함께 보여 준다.
  const blockedInstagram = failed && isInstagramBlocked(state.extract);
  const baseline = useMemo(() => formValuesFromDraft(failed ? null : state.extract?.draft), [failed, state.extract]);
  const [values, setValues] = useState<DraftFormValues>(baseline);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [caption, setCaption] = useState(state.payload?.caption ?? '');
  const [captionOpen, setCaptionOpen] = useState(false);
  const [recoveryOptionsOpen, setRecoveryOptionsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedPlace, setSavedPlace] = useState<Place | null>(() => state.savedPlace ?? null);
  const [savedFolders, setSavedFolders] = useState<MapFolder<MapFolderItem>[] | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [savedFolderName, setSavedFolderName] = useState<string | null>(null);
  // 접수 단계에서 바로 고르는 폴더(공유 시트에서 고른 폴더가 있으면 미리 선택).
  const [folderChoices, setFolderChoices] = useState<MapFolder<MapFolderItem>[]>([]);
  const [chosenFolderId, setChosenFolderId] = useState<string | null>(state.folderId ?? null);
  // 한 게시물의 여러 장소(체크해서 한 번에 담기).
  const [multiItems, setMultiItems] = useState<MultiExtractItem[] | null>(null);
  // 12차 D: 서버가 찾은 전체 개수·남은 개수(체크리스트가 전체와 맞는지 보여 준다).
  const [multiTotal, setMultiTotal] = useState<{ total: number | null; remaining: number | null }>({ total: null, remaining: null });
  /** 본 목록(글이 소개한 곳)의 개수 — 이 뒤는 '같은 주소의 다른 가게' 묶음이다. */
  const [multiMainCount, setMultiMainCount] = useState(0);
  // 13차 P1-2: 목록에 못 올린 덩어리(이름·주소를 읽지 못한 곳)의 머리줄을 `더 보기`로 보여 준다.
  const [multiUnreadable, setMultiUnreadable] = useState<string[]>([]);
  const [multiMoreOpen, setMultiMoreOpen] = useState(false);
  const [multiSelected, setMultiSelected] = useState<Record<number, boolean>>({});
  const [multiBusy, setMultiBusy] = useState(false);
  const [multiError, setMultiError] = useState<string | null>(null);
  // 핀 저장은 끝났고 폴더 담기만 실패한 상태(재시도 때 핀을 다시 만들지 않는다).
  const [multiSaved, setMultiSaved] = useState<BatchSaveState | null>(null);
  const [manualRequested, setManualEntry] = useState(false);
  const manualEntry = !captionOpen && (failed || manualRequested);
  const searchGeneration = useRef(0);
  const [undoing, setUndoing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchItems, setSearchItems] = useState<PlaceSearchItem[] | null>(null);
  // 7차 A: 검색 안내는 "앱이 스스로 돌린 검색"인지 함께 기억해야 한다. 초안 기준으로 자동 검색한
  // "후보를 찾지 못했어요"가 주소·좌표가 확정된 뒤에도 남아 '확인됨'을 스스로 부정했다.
  const [searchNotice, setSearchNotice] = useState<SearchNotice | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // 9차 D: 위도·경도 숫자칸은 기본 접힘. 위치 확인이 필요할 때만 자동으로 펼친다.
  // null = 사용자가 아직 고르지 않음(상태에 따라 자동), true/false = 직접 펼침·접음.
  const [coordEntryToggled, setCoordEntryToggled] = useState<boolean | null>(null);
  const [editReview, setEditReview] = useState(false);
  const [existingPlaces, setExistingPlaces] = useState<Place[] | null>(null);
  const [duplicateDismissed, setDuplicateDismissed] = useState(false);
  // 목록(200곳)에 없던 오래된 기록을 서버가 찾아낸 경우(응답 `duplicate: true`).
  const [duplicateFromServer, setDuplicateFromServer] = useState<Place | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [folderAdding, setFolderAdding] = useState(false);
  const [attachedPlace, setAttachedPlace] = useState<Place | null>(null);
  const [selectedOptionKey, setSelectedOptionKey] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  // 저장 전에 고른 사진(핀맵 보완): 저장이 끝난 뒤 장소에 붙인다.
  const [pendingPhotos, setPendingPhotos] = useState<PickedPhoto[]>([]);
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  // 1·5·10·20번째 저장 축하(브랜딩). 저장 직후 서버의 누적 개수로 판단한다.
  const [milestone, setMilestone] = useState<SaveMilestone | null>(null);
  const guard = useRef(new SaveGuard()).current;
  const scrollRef = useRef<ScrollViewInstance>(null);
  // 나가기 전에 물어볼 기준: 서버가 준 초안 그대로인지, 사람이 고쳤는지.
  const baselineValues = useMemo(
    () => state.extract || manualEntry ? baseline : null,
    [baseline, manualEntry, state.extract],
  );
  const draftEdited = useMemo(
    () => draftFormChanged(baselineValues, values) || pendingPhotos.length > 0,
    [baselineValues, pendingPhotos.length, values],
  );

  const say = useCallback((text: string | null, tone: NoticeTone = 'info') => {
    setNotice(text ? { text, tone } : null);
  }, []);

  /** 저장 직후 원탭 태그(#28): 누르는 즉시 서버에 저장하고 실패하면 되돌린다. */
  const [quickBusy, setQuickBusy] = useState<string | null>(null);
  const toggleTag = useCallback(
    async (tag: string) => {
      if (!savedPlace || quickBusy) return;
      const base = savedPlace.tags ?? [];
      const result = toggleQuickTag(base, tag);
      if (result.full) {
        say(`태그는 ${MAX_TAGS}개까지예요`, 'warn');
        return;
      }
      if (result.tags === base) return;
      setQuickBusy(tag);
      setSavedPlace({ ...savedPlace, tags: result.tags });
      try {
        const updated = await api.updatePlace(savedPlace.id, { tags: result.tags });
        setSavedPlace(updated);
        void haptic('success');
      } catch (error) {
        setSavedPlace({ ...savedPlace, tags: base });
        say(toUserMessage(error), 'error');
      } finally {
        setQuickBusy(null);
      }
    },
    [api, haptic, quickBusy, savedPlace, say],
  );

  // 12차 S1: 마지막으로 담은 폴더를 기억해 두었다가 다음 공유에서 미리 고른다(1탭 큐잉).
  // 우선순위는 공유 시트·서버가 준 폴더 → 기억해 둔 폴더이며, 지워진 폴더는 고르지 않는다.
  useEffect(() => {
    let active = true;
    void Promise.all([api.listFolders(), readDefaultFolderId(AsyncStorage, ownerKey)])
      .then(([{ items }, remembered]) => {
        if (!active) return;
        setFolderChoices(items);
        setChosenFolderId(preselectedFolderId(state.folderId, remembered, items));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [api, ownerKey, state.folderId]);

  const chosenFolder = folderChoices.find((item) => item.id === chosenFolderId) ?? null;

  const candidateFeedback = planFeedback('candidate', {
    userEnabled: motion.ready && motion.userEnabled,
    systemReduceMotion: motion.systemReduceMotion,
  });
  // 저장 성공(2026-12-17): 폭죽 대신 체크 표시가 스프링으로 작게 튄다 + 손끝 진동.
  // 모션을 꺼 두면 체크는 그대로 보이고 크기만 움직이지 않는다(저장은 언제나 그대로).
  const saveFeedback = planFeedback('save', {
    userEnabled: motion.ready && motion.userEnabled,
    systemReduceMotion: motion.systemReduceMotion,
  });

  // 새 초안이 오면 폼을 그 초안으로 채운다. (오류일 때는 사용자가 고친 값을 그대로 둔다)
  useEffect(() => {
    setValues(baseline);
    setEditReview(false);
    setFieldErrors({});
    const { name, region } = baseline;
    // 이름이 확실하지 않으면(문장·추측) 주소로 찾게 한다 — 서버가 준 이름을 그대로 검색하지 않는다.
    const confidentName = isNameConfirmed(state.extract);
    setSearchQuery(failed || !confidentName
      ? recoverySearchQuery(state.extract)
      : [name === '이름 미확인' ? null : name, region].filter(Boolean).join(' '));
    setSearchItems(null);
    setSearchNotice(null);
    setSavedPlace(state.savedPlace ?? null);
    setSavedFolders(null);
    setSavedFolderName(null);
    searchGeneration.current += 1;
    setSearching(false);
    setManualEntry(false);
    setDuplicateDismissed(false);
    setAttachedPlace(null);
    setSelectedOptionKey(null);
    setDetailsOpen(false);
    setCoordEntryToggled(null);
    setRecoveryOptionsOpen(false);
    setPendingPhotos([]);
    setPhotoNotice(null);
    setMilestone(null);
  }, [baseline, failed, state.extract]);

  useEffect(() => { if (state.savedPlace) setSavedPlace(state.savedPlace); }, [state.savedPlace]);
  useEffect(() => () => { searchGeneration.current += 1; }, []);

  // 받은 링크·캡션은 지우지 않고 캡션 칸에 그대로 둔다(다시 붙여넣게 하지 않는다).
  useEffect(() => {
    setCaption(state.payload?.caption ?? '');
    setCaptionOpen(false);
  }, [state.payload]);

  useEffect(() => {
    if (state.stage === 'extracting') say(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stage]);

  // 중복 즉시 안내용 목록(#9): 저장 전에 500곳을 내려받지 않고, 화면이 이미 가진 목록만 쓴다.
  // 최종 판정은 서버 응답(`duplicate`)이 한다 — 500곳 밖의 오래된 기록도 서버가 잡는다.
  useEffect(() => {
    setExistingPlaces(knownPlaces ?? []);
  }, [knownPlaces]);

  // 실제로 흐른 시간만 센다(가짜 퍼센트·남은 시간 없음).
  useEffect(() => {
    if (state.stage !== 'extracting' || !state.extractingSince) {
      setElapsedMs(0);
      return;
    }
    const startedAt = state.extractingSince;
    const tick = () => setElapsedMs(Date.now() - startedAt);
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [state.extractingSince, state.stage]);

  const coords = readCoordinate(values.latText, values.lngText);
  // 6차 A: 메뉴를 못 읽은 것은 확인 배지에서 빼고, 메뉴 칸의 조용한 문구로만 알린다.
  // 7차 A(전수): 사용자가 직접 고친 칸은 서버가 "확인 필요"라고 했어도 배지에서 뺀다.
  const review = useMemo(
    () => new Set(displayReviewFields(editedReviewFields(state.extract?.needs_review, baseline, values, coords.state === 'ok'))),
    [state.extract, baseline, values, coords.state],
  );
  const menusUnread = useMemo(
    () => (state.extract?.needs_review ?? []).includes('menus'),
    [state.extract],
  );
  // 12차 E: 메뉴 관련 문장은 경고 목록에서 빼고 메뉴 칸 안내로만 남긴다.
  const shownWarnings = useMemo(() => visibleWarnings(state.extract?.warnings), [state.extract]);
  const isReview = useCallback((field: string) => REVIEW_FIELDS.has(field) && review.has(field), [review]);
  const evidenceFor = useCallback(
    (field: string, hasValue: boolean): EvidenceState => fieldEvidence(hasValue, isReview(field)),
    [isReview],
  );
  // 9차 D: 위도·경도는 한 쌍 — 두 칸이 같은 배지(같은 아이콘·같은 글자)를 쓴다.
  const coordBadges = coordinateBadgePair(values.latText, values.lngText, isReview('coords'));
  const coordEntryExpanded = coordinateEntryOpen({
    needsAttention: coordinateNeedsAttention(values.latText, values.lngText, isReview('coords')),
    userToggled: coordEntryToggled,
  });
  // 12차 B: 사진에 적힌 주소(초안의 첫 값)와 지도에서 찾은 후보 주소.
  const addressCandidate = state.extract?.draft.address_candidate ?? null;
  const addressFromImage = baseline.address;
  const vocab = tagVocabulary.length > 0 ? tagVocabulary : (state.extract?.draft.tags ?? []);
  const payloadUrl = state.payload?.url ?? null;
  const platform = state.extract?.source_platform ?? state.payload?.platform ?? null;
  // 여러 곳이 적힌 글인지 먼저 가늠해 '여러 곳 담기'를 필요할 때만 보여 준다.
  const multiText = multiPlaceSourceText(
    state.payload?.caption, state.payload?.sharedText, state.extract?.draft.source_text,
  );
  const mayBeMulti = looksLikeMultiPlace(multiText);
  const confidencePercent = Math.round((state.extract?.confidence ?? 0) * 100);
  const captionNudge = needsCaptionForExtract(state.extract) && !state.needsCaption;
  const hasRecoveryLocation = selectedOptionKey?.startsWith('search-') && values.coordAccuracy === 'exact';
  const showDraft = Boolean((state.extract && !failed) || (manualEntry && (!failed || hasRecoveryLocation)));
  // 7차 A: 자동 검색의 "후보를 찾지 못했어요"는 주소·좌표가 확정되면 숨긴다.
  const searchMessage = useMemo(
    () => searchNoticeText(searchNotice, {
      coordsOk: coords.state === 'ok',
      address: values.address,
      addressNeedsReview: isReview('address'),
    }),
    [searchNotice, coords.state, values.address, isReview],
  );

  const chooseSavedFolder = async (folder?: MapFolder<MapFolderItem>) => {
    if (folderBusy || !savedPlace) return;
    setFolderBusy(true);
    try {
      if (folder) {
        await api.addFolderPlaces(folder.id, { place_id: savedPlace.id });
        setSavedFolderName(folder.title);
        setSavedFolders(null);
        onChanged?.();
      } else {
        setSavedFolders((await api.listFolders()).items.filter((item) => !item.place_ids.includes(savedPlace.id)));
      }
    } catch (error) {
      say(toUserMessage(error), 'error');
    } finally {
      setFolderBusy(false);
    }
  };
  const phase = extractPhase(elapsedMs);
  const slow = state.stage === 'extracting' && phase === 'slow';

  /**
   * X·취소·안드로이드 뒤로가기의 공통 길.
   * 분석 중에는 화면만 닫고 서버 작업은 이어간다. 취소 버튼만 작업을 멈춘다.
   */
  const requestClose = useCallback(() => {
    if (state.stage === 'extracting') {
      onDismiss();
      return;
    }
    if (savedPlace || !draftEdited) {
      onDismiss();
      return;
    }
    confirmAction({
      title: '고친 내용을 버릴까요?',
      message: '아직 저장하지 않았어요. 나가면 고친 가게명·주소·태그·메모가 사라져요.',
      confirmLabel: '버리고 나가기',
      onConfirm: onDismiss,
    });
  }, [draftEdited, onCancelExtract, onDismiss, savedPlace, state.stage]);

  useAndroidBack(requestClose);

  const update = useCallback(<K extends keyof DraftFormValues>(key: K, value: DraftFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    // 7차 A 전수 확인: 값을 고쳤는데 그 칸의 빨간 오류·검색 안내가 그대로 남아 있으면
    // "방금 고친 값"과 "예전 상태의 문장"이 한 화면에서 어긋난다. 고친 칸의 문장만 지운다.
    const cleared = key === 'latText' || key === 'lngText' ? ['coords'] : [String(key)];
    setFieldErrors((prev) => {
      if (!cleared.some((field) => field in prev)) return prev;
      const next = { ...prev };
      for (const field of cleared) delete next[field as keyof FieldErrors];
      return next;
    });
    if (key === 'name' || key === 'region' || key === 'address' || key === 'latText' || key === 'lngText') {
      // 검색 안내는 그때의 검색어에 대한 답이다. 이름·주소·좌표를 고치면 더 이상 그 값에 대한 답이 아니다.
      setSearchNotice(null);
    }
    say(null);
  }, [say]);

  const setTags = useCallback(
    (tags: string[]) => {
      setValues((prev) => ({ ...prev, tags: tags.slice(0, MAX_TAGS) }));
      say(null);
    },
    [say],
  );

  // AI 요약을 한줄 메모로 옮긴다(옮긴 뒤에도 메모 칸에서 고칠 수 있다).
  const saveSummaryAsNote = useCallback(() => {
    const note = summaryToNote(state.extract?.draft.ai_summary);
    if (!note) return;
    update('note', note);
    say('AI 요약을 메모에 넣었어요', 'info');
  }, [say, state.extract, update]);

  const applyCandidate = useCallback((item: PlaceSearchItem) => {
    if (!singleLocatedCandidate([item])) return;
    setValues((prev) => ({ ...formValuesForCandidate(prev, {
      name: item.name, region: item.region ?? null, address: item.road_address || item.address || null,
      lat: item.lat, lng: item.lng, precision: item.precision,
    }), category: categoryForSearchItem(item) }));
    say(item.precision === 'approx' ? '동네 중심 위치로 채웠어요.' : '후보 위치로 채웠어요.');
  }, [say]);

  const lookupPlace = useCallback(
    async (name: string, region: string | null) => {
      const query = [name, region].filter(Boolean).join(' ').trim();
      if (!query) return;
      const generation = ++searchGeneration.current;
      setSearching(true);
      setSearchItems(null);
      setSearchNotice(null);
      try {
        const data = await api.searchPlaces(query, 5);
        if (generation !== searchGeneration.current) return;
        setSearchItems(data.items);
        const first = singleLocatedCandidate(data.items);
        if (first && !failed) applyCandidate(first);
        else if (first) setSearchNotice({ text: '검색 결과에서 장소를 고르세요', auto: false });
        else if (data.items.length > 1) setSearchNotice({ text: '동명이점이 여러 곳이에요', auto: false });
        else if (data.items.length === 0) {
          setSearchNotice({ text: '후보를 찾지 못했어요. 동네 이름을 넣거나 위치를 직접 입력하세요', auto: false });
        } else {
          setSearchNotice({ text: data.warnings[0] ?? '위치를 찾은 후보가 없어요.', auto: false });
        }
      } catch (error) {
        if (generation !== searchGeneration.current) return;
        setSearchItems(null);
        setSearchNotice({ text: toUserMessage(error), auto: false });
      } finally {
        if (generation === searchGeneration.current) setSearching(false);
      }
    },
    [api, applyCandidate, failed],
  );

  /**
   * 장소 검색. `auto` 는 앱이 초안을 보고 스스로 돌린 검색이라는 뜻이다(7차 A).
   * 자동 검색의 "후보를 찾지 못했어요"는 주소·좌표가 확정되면 화면에서 사라진다.
   */
  const searchPlace = useCallback(async (text: string, auto = false) => {
    const query = text.trim();
    if (!query) {
      setSearchNotice({ text: '가게명이나 주소를 입력해 주세요.', auto });
      return;
    }
    const generation = ++searchGeneration.current;
    setSearching(true);
    setSearchItems(null);
    setSelectedOptionKey((key) => key?.startsWith('search-') ? null : key);
    setSearchNotice(null);
    try {
      const data = await api.searchPlaces(query, 5);
      if (generation !== searchGeneration.current) return;
      setSearchItems(data.items);
      if (data.items.length === 0) setSearchNotice({ text: '후보를 찾지 못했어요. 동네 이름을 넣거나 위치를 직접 입력하세요', auto });
      else if (data.warnings.length > 0) {
        const warning = data.warnings[0];
        if (warning) setSearchNotice({ text: warning, auto });
      }
    } catch (error) {
      if (generation !== searchGeneration.current) return;
      setSearchItems(null);
      setSearchNotice({ text: toUserMessage(error), auto });
    } finally {
      if (generation === searchGeneration.current) setSearching(false);
    }
  }, [api]);

  useEffect(() => {
    // 실패했거나 이름이 확실하지 않으면 주소로 먼저 찾아 본다(문장을 검색어로 쓰지 않는다).
    const query = failed || !isNameConfirmed(state.extract) ? recoverySearchQuery(state.extract) : '';
    if (query) void searchPlace(query, true);
  }, [failed, searchPlace, state.extract]);

  const editSearchQuery = (query: string) => {
    searchGeneration.current += 1;
    setSearching(false);
    setSearchItems(null);
    setSearchNotice(null);
    setSelectedOptionKey((key) => key?.startsWith('search-') ? null : key);
    setSearchQuery(query);
  };

  // 후보 목록: 서버 초안의 다른 이름 + 장소 검색 결과(좌표 포함).
  const options = useMemo<CandidateOption[]>(() => {
    const list: CandidateOption[] = [];
    const seen = new Set<string>();
    const push = (option: CandidateOption) => {
      const key = `${option.name.trim().toLowerCase()}|${(option.address || option.region || '').trim().toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push(option);
    };
    if (state.extract?.candidates?.length) {
      const { name, region, address, lat, lng, coord_accuracy: precision } = state.extract.draft;
      if (name.trim() && name !== '이름 미확인') {
        push({
          key: 'extract-primary',
          name,
          region: region ?? null,
          address: failed ? null : address ?? null,
          lat: failed ? null : lat ?? null,
          lng: failed ? null : lng ?? null,
          precision: failed || (precision !== 'exact' && precision !== 'approx') ? null : precision,
          origin: 'extract',
          confidence: null,
        });
      }
    }
    (state.extract?.candidates ?? []).forEach((candidate, index) => {
      push({
        key: `extract-${index}`,
        name: candidate.name,
        region: candidate.region ?? null,
        address: null,
        lat: null,
        lng: null,
        precision: null,
        origin: 'extract',
        confidence: candidate.confidence ?? null,
      });
    });
    (searchItems ?? []).forEach((item, index) => {
      push({
        key: `search-${index}`,
        name: item.name,
        region: item.region ?? null,
        category: categoryForSearchItem(item),
        address: item.road_address || item.address,
        lat: item.lat,
        lng: item.lng,
        precision: item.precision,
        origin: 'search',
        confidence: null,
        placeUrl: item.kakao_place_url || item.place_url || null,
      });
    });
    return list;
  }, [failed, searchItems, state.extract]);

  const visibleOptions = manualEntry ? options.filter((option) => option.origin === 'extract') : options;

  const selectOption = useCallback(
    (option: CandidateOption) => {
      if (failed && option.origin === 'search' && (option.precision !== 'exact' || !singleLocatedCandidate([option]))) {
        say('정확한 위치를 확인하지 못했어요', 'warn');
        return;
      }
      searchGeneration.current += 1;
      setSearching(false);
      setSelectedOptionKey(option.key);
      setValues((prev) => ({ ...formValuesForCandidate(prev, option), category: option.category ?? prev.category }));
      setSearchQuery(option.address ?? [option.name, option.region].filter(Boolean).join(' '));
      if (singleLocatedCandidate([option])) {
        say(`${option.name} 위치로 채웠어요`);
      } else {
        say('이 후보의 위치를 찾고 있어요…');
        void lookupPlace(option.name, option.region);
      }
    },
    [failed, lookupPlace, say],
  );

  // 기존 저장 목록과 비교(이름+주소·이름+근접 좌표). 링크가 같다는 것만으로는 접지 않는다
  // — 한 영상에 서로 다른 가게가 여럿 나올 수 있다(서버 중복 판정과 같은 규칙).
  // 서버가 찾아낸 기록이 있으면 그것을 먼저 보여 준다.
  const duplicate = useMemo<DuplicateMatch | null>(() => {
    if (duplicateFromServer) {
      return { place: duplicateFromServer, reason: 'name_address', distanceM: null };
    }
    if (savedPlace || duplicateDismissed || !existingPlaces || existingPlaces.length === 0) return null;
    return findDuplicatePlace(existingPlaces, {
      name: values.name,
      address: values.address,
      lat: coords.lat,
      lng: coords.lng,
    });
  }, [coords.lat, coords.lng, duplicateDismissed, duplicateFromServer, existingPlaces, savedPlace, values.address, values.name]);

  const draftKey = useMemo(
    () => createDraftKey({ url: payloadUrl, text: state.payload?.caption ?? null, name: values.name }),
    [payloadUrl, state.payload?.caption, values.name],
  );

  /** 저장 전에 사진 한 장을 고른다(아직 서버에 올리지 않고 미리보기만). */
  const addPendingPhoto = useCallback(async () => {
    if (pickingPhoto) return;
    setPickingPhoto(true);
    setPhotoNotice(null);
    try {
      const picked = await pickPlacePhoto(loadExpoImagePicker());
      if (picked) setPendingPhotos((current) => [...current, picked].slice(0, 5));
    } catch (error) {
      setPhotoNotice(error instanceof PhotoPickError ? error.message : toUserMessage(error));
    } finally {
      setPickingPhoto(false);
    }
  }, [pickingPhoto]);

  /** 저장된 장소에 고른 사진을 차례로 붙인다. 일부 실패는 알리고 저장 자체는 유지한다. */
  const uploadPendingPhotos = useCallback(
    async (place: Place): Promise<Place> => {
      if (pendingPhotos.length === 0) return place;
      let photos = place.photos ?? [];
      let failed = 0;
      for (const picked of pendingPhotos) {
        try {
          const result = await api.addPlacePhoto(place.id, {
            data_base64: picked.base64,
            mime: picked.mime,
            width: picked.width,
            height: picked.height,
          });
          photos = result.photos;
        } catch {
          failed += 1;
        }
      }
      setPendingPhotos([]);
      if (failed > 0) say(`${failed}장은 올리지 못했어요. 장소 상세에서 다시 붙여 주세요.`, 'warn');
      return { ...place, photos, photo_count: photos.length };
    },
    [api, pendingPhotos, say],
  );

  const save = useCallback(async (candidate?: CandidateOption, options: { allowNoLocation?: boolean } = {}) => {
    if (saving || savedPlace) return;
    if (failed && !hasRecoveryLocation && candidate?.origin !== 'search') {
      say('정확한 위치가 있는 곳을 고르세요', 'warn');
      return;
    }
    // 아직 초안이 없으면 저장 대신 캡션 입력으로 안내한다.
    if (!state.extract && !manualEntry) {
      say(
        state.stage === 'extracting'
          ? '링크 읽는 중…'
          : '캡션을 넣고 다시 찾아 주세요',
        'warn',
      );
      setCaptionOpen(true);
      return;
    }
    const chosen = candidate ? { ...formValuesForCandidate(values, candidate), category: candidate.category ?? values.category } : values;
    const chosenCoords = readCoordinate(chosen.latText, chosen.lngText);
    const matchedDuplicate = candidate && existingPlaces ? findDuplicatePlace(existingPlaces, {
      name: chosen.name, address: chosen.address, lat: chosenCoords.lat, lng: chosenCoords.lng,
      placeKey: placeKeyFromUrl(candidate.placeUrl),
    }) : duplicate;
    const key = candidate ? createDraftKey({ url: payloadUrl, text: state.payload?.caption ?? null, name: chosen.name }) : draftKey;
    const decision = decideSave({
      name: chosen.name,
      latText: chosen.latText,
      lngText: chosen.lngText,
      duplicate: matchedDuplicate,
      allowDuplicate: !candidate && duplicateDismissed,
      allowNoLocation: options.allowNoLocation,
    });
    if (decision.kind === 'blocked') {
      say(decision.message, 'warn');
      if (decision.blockers.includes('location')) {
        setDetailsOpen(true);
        // 위치 때문에 막혔으면 숫자칸도 펼쳐 둔다 — 접힌 채로 두면 어디를 고칠지 볼 수 없다(9차 A·D).
        setCoordEntryToggled(true);
        setSearchNotice({ text: decision.solutions[decision.solutions.length - 1] ?? '', auto: false });
      }
      return;
    }
    if (decision.kind === 'duplicate') {
      say('이미 저장한 장소예요. 아래 기존 기록 카드에서 골라 주세요.', 'warn');
      return;
    }
    if (decision.kind === 'ready' && decision.locationless) {
      // 위치를 확인하지 못한 채 저장(#8): '위치 미정'으로 담고 상세에서 나중에 위치를 정한다.
      say('위치 없이 저장돼요', 'info');
    }

    const nameConfirmedByUser = Boolean(values.name.trim())
      && values.name.trim() !== (state.extract?.draft.name ?? '').trim();
    const attempt = guard.tryStart(key);
    if (attempt === 'duplicate') {
      say('이미 저장한 장소예요. 목록에서 확인해 주세요.', 'warn');
      return;
    }
    if (attempt === 'in_flight') return;

    const ambiguous = Boolean(candidate && (state.extract?.candidates?.length || failed) &&
      (chosen.name !== state.extract?.draft.name?.trim() || chosen.address !== state.extract?.draft.address?.trim()));
    const built = buildPlacePayload(ambiguous ? { ...chosen, menusText: '' } : chosen, {
      sourceUrl: state.extract?.draft.source_url ?? payloadUrl,
      sourcePhotoUrl: failed || ambiguous ? null : state.extract?.draft.source_photo_url,
      sourceText: state.extract?.draft.source_text || state.payload?.caption || state.payload?.sharedText || null,
      sourcePlatform: state.extract?.source_platform ?? state.payload?.platform ?? null,
      aiSummary: failed || ambiguous ? null : state.extract?.draft.ai_summary ?? null,
      // 세부 업종(베이커리·브런치 등)은 초안에 있으면 함께 저장한다(#45).
      // 7차 A: 사용자가 카테고리를 초안과 다르게 골랐으면 그 세부 업종은 더 이상 이 장소를 설명하지 않는다.
      subCategory: failed || ambiguous ? null : (keepsCategoryDetail(state.extract?.draft.category, chosen.category, state.extract?.draft.category_detail) ? state.extract?.draft.category_detail ?? null : null),
    });
    if (!built.ok) {
      guard.fail(key);
      setFieldErrors(built.errors);
      say(built.message, 'error');
      return;
    }

    setSaving(true);
    say(null);
    setFieldErrors({});
    try {
      const created = onSaveDraft ? await onSaveDraft(built.payload) : await api.createPlace(built.payload, {
        allowDuplicate: !candidate && duplicateDismissed,
        // 위치 없이 저장(#8): 이름으로 지오코딩해 엉뚱한 좌표를 붙이지 않는다.
        skipGeocode: options.allowNoLocation,
      });
      // 서버가 오래된 동일 장소를 찾아냈으면 새 핀을 만들지 않았다(200 duplicate).
      if (created.duplicate && !duplicateDismissed) {
        guard.fail(key);
        setDuplicateFromServer(created);
        say('이미 내 지도에 있는 곳이에요. 아래 기존 기록 카드에서 골라 주세요.', 'warn');
        return;
      }
      const place = await uploadPendingPhotos(created);
      // 접수 단계에서 고른 폴더에 바로 담는다(서버가 이미 담았으면 중복 없이 지나간다).
      if (chosenFolderId) {
        try {
          await api.addFolderPlaces(chosenFolderId, { place_id: place.id });
          setSavedFolderName(chosenFolder?.title ?? null);
        } catch {
          say('장소는 저장했지만 폴더에 담지 못했어요. 상세에서 다시 담아 주세요.', 'warn');
        }
      }
      // 12차 S1: 이번에 담은 폴더를 다음 공유의 기본값으로 기억한다('폴더 없이'도 기억한다).
      void rememberDefaultFolderId(AsyncStorage, ownerKey, chosenFolderId);
      guard.succeed(key);
      setSavedPlace(place);
      // 5차 C-1: 서버가 확신하지 못한 이유를 기기에 남긴다 — 상세 상단에서 "왜 위치가 없는지"를 보여 준다.
      // 서버 스키마는 그대로다(장소 id별 AsyncStorage 한 칸).
      void savePlaceReviewNote(
        AsyncStorage,
        place.id,
        reviewNoteFrom(state.extract, {
          hasCoords: place.has_coords,
          // 사용자가 이름을 고쳐 저장했으면 "이름 확인" 이유는 이미 풀린 것이다(6차 B).
          confirmedFields: nameConfirmedByUser ? ['name'] : [],
        }),
      );
      // 저장이 실제로 끝난 순간에만 울린다(실패·중복 차단에는 진동 없음).
      void haptic('success');
      onSavedCommitted?.(place);
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      // 누적 저장 개수는 서버(`/api/auth/me`)가 기준이다(목록 필터·페이지와 무관).
      setMilestone(null);
      void api
        .getMe()
        .then((me) => setMilestone(milestoneForSave(me.stats.total)))
        .catch(() => undefined);
    } catch (error) {
      guard.fail(key);
      say(toUserMessage(error), 'error');
    } finally {
      setSaving(false);
    }
  }, [
    api,
    chosenFolder,
    chosenFolderId,
    draftKey,
    ownerKey,
    duplicate,
    duplicateDismissed,
    existingPlaces,
    failed,
    guard,
    hasRecoveryLocation,
    onSavedCommitted,
    onSaveDraft,
    manualEntry,
    payloadUrl,
    say,
    savedPlace,
    saving,
    state.extract,
    state.payload,
    uploadPendingPhotos,
    values,
  ]);

  const chooseCandidate = (option: CandidateOption) => {
    hapticLight('select');
    selectOption(option);
    if (existingPlaces && option.precision === 'exact' && option.address?.trim() && singleLocatedCandidate([option])) {
      setDuplicateDismissed(false);
      void save(option);
    }
  };

  // 실수로 저장한 경우를 한 번에 되돌린다(애니메이션을 기다리지 않는다).
  const undo = useCallback(async () => {
    if (!savedPlace || undoing) return;
    const target = savedPlace;
    setUndoing(true);
    try {
      await api.deletePlace(target.id);
      guard.forget(draftKey);
      setSavedPlace(null);
      setDuplicateDismissed(false);
      setMilestone(null);
      say(undoNotice(target.name), 'info');
      onUndoCommitted?.();
      onChanged?.();
    } catch (error) {
      say(`되돌리지 못했어요. ${toUserMessage(error)}`, 'error');
    } finally {
      setUndoing(false);
    }
  }, [api, draftKey, guard, onChanged, onUndoCommitted, say, savedPlace, undoing]);

  const attachToExisting = useCallback(async () => {
    if (!duplicate || attaching) return;
    const patch = buildAttachPatch(duplicate.place, {
      sourceUrl: payloadUrl,
      sourceText: state.payload?.caption || state.payload?.sharedText || state.extract?.draft.source_text || null,
      note: values.note,
    });
    if (!hasPatchContent(patch)) {
      say(attachNotice(patch), 'warn');
      return;
    }
    setAttaching(true);
    try {
      const updated = await uploadPendingPhotos(await api.updatePlace(duplicate.place.id, patch));
      setAttachedPlace(updated);
      say(attachNotice(patch), 'info');
      onChanged?.();
    } catch (error) {
      say(toUserMessage(error), 'error');
    } finally {
      setAttaching(false);
    }
  }, [api, attaching, duplicate, onChanged, payloadUrl, say, state.extract, state.payload, uploadPendingPhotos, values.note]);

  /** 중복 카드에서 바로 "고른 폴더에 담기". 새 핀을 만들지 않고 기존 장소를 폴더에 넣는다. */
  const addDuplicateToFolder = useCallback(async () => {
    if (!duplicate || !chosenFolderId || folderAdding) return;
    setFolderAdding(true);
    try {
      await api.addFolderPlaces(chosenFolderId, { place_id: duplicate.place.id });
      say(`이미 있던 ‘${duplicate.place.name}’을 ${chosenFolder?.title ?? '폴더'}에 담았어요.`, 'info');
      onSaved(duplicate.place);
    } catch (error) {
      say(toUserMessage(error), 'error');
    } finally {
      setFolderAdding(false);
    }
  }, [api, chosenFolder, chosenFolderId, duplicate, folderAdding, onSaved, say]);

  /** 한 게시물에서 여러 장소를 찾아 체크 목록으로 보여 준다. */
  const openMulti = useCallback(async () => {
    if (multiBusy || savedPlace) return;
    setMultiBusy(true);
    setMultiError(null);
    try {
      // 12차 D: 예전에는 8곳에서 잘렸다. 서버가 찾은 전체를 받아 체크리스트가 전체 개수와 맞게 한다.
      const response = await api.extractMany({ url: payloadUrl, text: multiText, limit: 30 });
      if (response.items.length < 2) {
        say('한 곳만 찾았어요', 'info');
        setMultiItems(null);
        return;
      }
      // 글에 없는 '같은 주소의 다른 가게'는 따로 묶고 기본 체크 해제한다.
      const groups = splitSameAddressCandidates(
        response.items,
        state.extract?.draft.address ?? null,
        multiText,
      );
      // 본 목록 → 같은 주소의 다른 가게 순서로 붙여 인덱스를 유지한다(저장 로직이 인덱스를 쓴다).
      const ordered = [...groups.main, ...groups.sameAddress];
      setMultiItems(ordered);
      setMultiSelected(initialMultiSelection({ main: groups.main.length, sameAddress: groups.sameAddress.length }));
      setMultiMainCount(groups.main.length);
      setMultiTotal({
        total: response.total ?? ordered.length,
        remaining: response.remaining ?? Math.max(0, (response.total ?? ordered.length) - ordered.length),
      });
      setMultiUnreadable((response.unreadable ?? []).map((item) => item.label).filter(Boolean));
      setMultiMoreOpen(false);
      setMultiSaved(null);
    } catch (error) {
      setMultiError(toUserMessage(error));
    } finally {
      setMultiBusy(false);
    }
  }, [api, multiBusy, multiText, payloadUrl, savedPlace, say, state.extract]);

  /** 체크한 장소만 한 번에 담는다(고른 폴더에 함께 넣는다). */
  const saveMulti = useCallback(async () => {
    if (!multiItems || multiBusy) return;
    const pickedIndexes = multiItems.map((_, index) => index).filter((index) => multiSelected[index]);
    if (!pickedIndexes.length) {
      setMultiError('담을 장소를 하나 이상 골라 주세요.');
      return;
    }
    const picked = pickedIndexes
      .map((index) => multiItems[index])
      .filter((item): item is MultiExtractItem => Boolean(item));
    setMultiBusy(true);
    setMultiError(null);
    try {
      const built = picked.map((item) => buildPlacePayload(formValuesFromDraft(item.draft), {
        sourceUrl: payloadUrl,
        sourceText: state.payload?.caption || state.payload?.sharedText || item.draft.source_text || null,
        sourcePlatform: platform,
        // 체크해 한 번에 담을 때도 세부 업종을 잃지 않는다(5차 점검 F3).
        subCategory: item.draft.category_detail ?? null,
      }));
      const failedBuild = built.find((item) => !item.ok);
      if (failedBuild && !failedBuild.ok) {
        setMultiError(failedBuild.message);
        return;
      }
      const payloads = built.flatMap((item) => (item.ok ? [item.payload] : []));
      // 핀 저장과 폴더 담기를 나눈다. 폴더 담기만 실패하면 저장된 핀을 유지하고
      // 같은 버튼으로 폴더 담기만 다시 시도한다(7차 점검 · 서우 님 제보).
      const outcome = await saveBatchToFolder(api, payloads.map((place) => ({ place })), {
        folderId: chosenFolderId,
        folderTitle: chosenFolder?.title ?? null,
        previous: multiSaved,
      });
      if (outcome.status === 'save-failed') {
        setMultiError(toUserMessage(outcome.error));
        return;
      }
      if (outcome.status === 'failed') {
        // 모두 실패: 성공 알림·진동 없이 카드를 그대로 두고 다시 시도하게 한다.
        setMultiSaved(outcome.state);
        setMultiError(batchFailedMessage(outcome.state));
        return;
      }
      if (outcome.status === 'partial') {
        // 일부만 저장: 실패한 카드만 남기고 나머지는 목록에서 뺀다.
        const failedItems = pickFailedItems(multiItems, pickedIndexes, outcome.state.failedIndexes);
        if (failedItems.length > 0) {
          setMultiItems(failedItems);
          setMultiSelected(Object.fromEntries(failedItems.map((_, index) => [index, true])));
        }
        setMultiSaved({ ...outcome.state, failedIndexes: failedItems.map((_, index) => index) });
        setMultiError(batchPartialMessage(outcome.state));
        return;
      }
      if (outcome.status === 'folder-failed') {
        setMultiSaved(outcome.state);
        setMultiError(batchFolderMessage(outcome.state));
        return;
      }
      void haptic('success');
      say(
        `${outcome.state.createdCount || outcome.state.savedIds.length}곳을 담았어요${chosenFolder ? ` · ${chosenFolder.title}` : ''}` +
          (outcome.state.skippedCount ? ` (${outcome.state.skippedCount}곳은 이미 있어요)` : ''),
        'info',
      );
      setMultiSaved(null);
      setMultiItems(null);
      onChanged?.();
    } catch (error) {
      setMultiError(toUserMessage(error));
    } finally {
      setMultiBusy(false);
    }
  }, [api, chosenFolder, chosenFolderId, multiBusy, multiItems, multiSaved, multiSelected, onChanged, payloadUrl, platform, say, state.payload]);

  const sourceText = payloadUrl ?? state.payload?.caption.slice(0, 120) ?? '공유한 내용';
  const compactReview = state.stage === 'ready' && showDraft && !savedPlace && !editReview && !manualEntry && !captionOpen
    && visibleOptions.length === 0 && !duplicate && coords.state === 'ok' && values.coordAccuracy === 'exact'
    && Boolean(values.name.trim()) && !['name', 'address', 'coords'].some((field) => review.has(field));
  const failedLookup = failed && !savedPlace;
  // 13차 P1-2: 다중 선택 중에는 단일 저장 CTA('장소를 찾았어요' 카드·고정 저장 버튼)를 숨긴다.
  // 고정 푸터에는 대신 '선택한 N곳 담기'를 두어 스크롤과 무관하게 눌리게 한다.
  const multiOpen = Boolean(multiItems) && !savedPlace;
  const showFooterActions = (!failedLookup || (hasRecoveryLocation && !captionOpen)) && !multiOpen;
  // 13차 P1-2: `9곳 중 4곳`처럼 남은 곳이 있으면 `더 보기`로 나머지 머리줄을 보여 준다.
  const multiMore = multiItems
    ? multiCountLabel({ total: multiTotal.total, shown: multiItems.length, remaining: multiTotal.remaining }).more
    : null;

  // 쏙핀식 사진 카드(2026-12-08): 저장 확인도 사진 위에 이름·카테고리 칩·주소를 얹어 보여 준다.
  // 저장 전에는 공유한 게시물 사진, 저장 뒤에는 내가 올린 사진 → 구글 매장 사진 순으로 쓴다.
  const savedOwnPhoto = primaryPhoto(savedPlace?.photos);
  const savedPhoto = savedPlace && savedOwnPhoto
    ? photoUri(api.baseUrl, savedOwnPhoto, { width: PHOTO_DETAIL_WIDTH })
    : null;
  const draftPhotoRaw = (state.extract?.draft.source_photo_url ?? '').trim();
  const draftPhoto = /^https?:\/\//i.test(draftPhotoRaw) ? draftPhotoRaw : null;
  const savedOverlay = savedPlace ? (
    <PlaceHeroOverlay name={savedPlace.name} category={savedPlace.category}
      address={savedPlace.address || savedPlace.region} saved />
  ) : null;
  const draftOverlay = (
    <PlaceHeroOverlay name={values.name.trim()} category={values.category}
      address={values.address || values.region} />
  );
  const showDraftHero = !savedPlace && !failedLookup && state.stage === 'ready' && Boolean(values.name.trim());

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      {/* 쏙핀식 머리말: 왼쪽 ✕ · 가운데 제목 · 오른쪽 빈 자리(제목이 정확히 가운데 온다). */}
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm, paddingHorizontal: gutter }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={requestClose} style={styles.close}>
          <Ionicons name="close" size={20} color={colors.inkSoft} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text accessibilityRole="header" style={[styles.title, shortScreen && styles.titleCompact]}>{failedLookup ? '장소를 저장하지 못했어요' : '장소 저장하기'}</Text>
          {!failedLookup ? <Text style={styles.subtitle}>{describeShareSource(state.payload)}</Text> : null}
        </View>
        <View style={styles.closeSpacer} />
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[styles.body, { paddingHorizontal: gutter, paddingBottom: showFooterActions || notice ? spacing.lg : insets.bottom + spacing.lg }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* 저장 완료는 글과 지도 핀으로 확인한다. */}
        {savedPlace ? (
          <View style={[styles.card, styles.savedCard]} accessibilityLiveRegion="polite">
            <FadeView replayKey={savedPlace.id} rise={0} style={styles.savedTop}>
              {/* 저장 완료 표시: 장식(폭죽) 없이 체크만 스프링으로 톡 튄다. */}
              <Pop trigger={savedPlace.id} animated={saveFeedback.celebrate}>
                <View style={styles.savedMark}>
                  <Ionicons name="checkmark" size={20} color={colors.onPrimary} />
                </View>
              </Pop>
              <View style={styles.savedText}>
                <Text style={styles.savedTitle}>
                  {state.extract?.auto_save === 'existing' ? '이미 담은 장소예요' : '내 지도에 담았어요'}
                </Text>
                {savedFolderName ? <Text style={styles.savedMeta}>{savedFolderName} 폴더</Text> : null}
              </View>
            </FadeView>
            {/* 저장 확인 카드: 사진 위에 이름·카테고리 칩·주소를 얹는다. */}
            {savedPhoto ? (
              <View style={styles.shareHero}>
                <AppImage uri={savedPhoto} style={styles.shareHeroPhoto} contentFit="cover"
                  tintSeed={savedOwnPhoto?.id ?? savedPlace.id}
                  accessibilityLabel={`${savedPlace.name} 사진`}
                  fallback={<View style={styles.shareHeroFallback}>
                    <Ionicons name="image-outline" size={24} color={colors.inkFaint} />
                  </View>} />
                <PhotoScrim />
                {savedOverlay}
              </View>
            ) : (
              <VenuePhoto api={api} placeId={savedPlace.id} height={PLACE_HERO_HEIGHT} overlay={savedOverlay}
                fallback={<PlaceCover place={savedPlace} height={PLACE_HERO_HEIGHT} overlay={savedOverlay} />} />
            )}
            {milestone ? (
              <View style={styles.milestone} accessibilityLiveRegion="polite">
                <Text style={styles.milestoneBadge}>{milestone.badge}</Text>
                <Text style={styles.milestoneText}>{milestone.message}</Text>
              </View>
            ) : null}
            <CoordinatePreviewMap
              lat={savedPlace.lat}
              lng={savedPlace.lng}
              label={savedPlace.name}
              accuracy={savedPlace.coord_accuracy}
              height={116}
              highlight
            />
            <SourcePostCard
              url={savedPlace.source_url ?? payloadUrl}
              platform={savedPlace.source_platform ?? platform}
              tone="white"
              compact
              style={styles.savedSource}
            />
            <View style={styles.quickTags}>
              <Text style={styles.quickTitle}>왜 저장했나요?</Text>
              <View style={styles.quickRow}>
                {QUICK_TAGS.map((tag) => {
                  const on = (savedPlace.tags ?? []).includes(tag);
                  return (
                    <PressableScale
                      key={tag}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on, disabled: quickBusy === tag }}
                      accessibilityLabel={`태그 ${tag}${on ? ' 빼기' : ' 더하기'}`}
                      disabled={quickBusy === tag}
                      onPress={() => void toggleTag(tag)}
                      hitSlop={{ top: 8, bottom: 8 }}
                      style={[styles.quickChip, on ? styles.quickChipOn : null]}
                    >
                      <Text style={[styles.quickChipText, on ? styles.quickChipTextOn : null]}>{tag}</Text>
                    </PressableScale>
                  );
                })}
              </View>
            </View>
            {savedFolders?.length === 0 ? <Text style={styles.savedMeta}>추가할 수 있는 폴더가 없어요.</Text> : null}
            {savedFolders?.map((folder) => (
              <Button key={folder.id} label={folder.title} size="sm" variant="secondary" disabled={folderBusy}
                onPress={() => void chooseSavedFolder(folder)} />
            ))}
          </View>
        ) : null}

        {/* 저장 전 확인도 사진 카드로: 공유한 게시물 사진 위에 뽑은 이름·카테고리·주소. */}
        {showDraftHero ? (
          <View style={styles.shareHero}>
            {draftPhoto ? (
              <>
                <AppImage uri={draftPhoto} style={styles.shareHeroPhoto} contentFit="cover"
                  tintSeed={state.extract?.draft.source_url ?? draftPhoto}
                  accessibilityLabel={`${values.name} 사진`}
                  fallback={<View style={styles.shareHeroFallback}>
                    <Ionicons name="image-outline" size={24} color={colors.inkFaint} />
                  </View>} />
                <PhotoScrim />
                {draftOverlay}
              </>
            ) : (
              // 사진이 없으면 사진 없는 카드(잉크 글자) 톤으로 — 검정 스크림 위 흰 글자가 사라지지 않게.
              <PlaceCover place={{ category: values.category }} style={StyleSheet.absoluteFill} overlay={draftOverlay} />
            )}
          </View>
        ) : null}

        {!compactReview && !failedLookup && !savedPlace && state.stage !== 'extracting' ? <View style={styles.card}>
          <View style={styles.sourceRow}>
            <Ionicons name={sourcePlatformIcon(platform)} size={16} color={colors.accent} />
            <Text style={styles.sourceText} numberOfLines={2}>
              {sourceText}
            </Text>
            <SourceBadge platform={platform} />
          </View>
          {state.payload?.caption ? (
            <Text style={styles.captionPreview} numberOfLines={3}>
              {state.payload.caption}
            </Text>
          ) : null}
        </View> : null}

        {/* 접수 단계에서 저장할 폴더를 바로 고른다(저장 뒤 폴더에 담기). */}
        {!savedPlace && !failedLookup && folderChoices.length > 0 ? (
          <View style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>어디에 담을까요?</Text>
              <Text style={styles.sectionHint}>안 골라도 내 지도에 저장돼요.</Text>
            </View>
            <View style={styles.folderChips} accessibilityLabel="저장할 폴더 고르기">
              <PressableScale accessibilityRole="button" accessibilityState={{ selected: !chosenFolderId }}
                onPress={() => setChosenFolderId(null)}
                style={[styles.folderChip, !chosenFolderId ? styles.folderChipOn : null]}>
                <Text style={[styles.folderChipText, !chosenFolderId ? styles.folderChipTextOn : null]}>폴더 없이</Text>
              </PressableScale>
              {folderChoices.map((folder) => {
                const on = chosenFolderId === folder.id;
                return (
                  <PressableScale key={folder.id} accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${folder.title} 폴더${folder.role === 'editor' ? ', 함께 담는 폴더' : ''}`}
                    onPress={() => setChosenFolderId(on ? null : folder.id)}
                    style={[styles.folderChip, on ? styles.folderChipOn : null]}>
                    <Text style={[styles.folderChipText, on ? styles.folderChipTextOn : null]} numberOfLines={1}>
                      {folder.title}
                    </Text>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* 한 게시물에 여러 장소가 있으면 체크해 한 번에 담는다. */}
        {!savedPlace && !failedLookup && mayBeMulti ? (
          multiItems ? (
            <View style={styles.card}>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>여러 곳이 보여요</Text>
                <Text style={styles.sectionHint}>
                  {multiSaved?.failedCount
                    ? '저장하지 못한 곳만 남겼어요. 다시 시도해 주세요.'
                    : `${multiCountLabel({ total: multiTotal.total, shown: multiItems.length, remaining: multiTotal.remaining }).summary} · 담을 곳만 체크해 주세요.`}
                </Text>
                {/* 12차 D: 잘려서 보이지 않는 후보가 있으면 개수를 숨기지 않는다.
                    13차 P1-2: 개수만 적지 않고 `더 보기`로 나머지 곳의 이름을 볼 수 있게 한다. */}
                {multiMore ? (
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityState={{ expanded: multiMoreOpen }}
                    accessibilityLabel={`${multiMore} ${multiMoreOpen ? '접기' : '더 보기'}`}
                    onPress={() => setMultiMoreOpen((open) => !open)}
                    style={styles.multiMoreRow}
                  >
                    <Text style={styles.multiMoreText}>{multiMore}</Text>
                    <Text style={styles.multiMoreAction}>{multiMoreOpen ? '접기' : '더 보기'}</Text>
                    <Ionicons name={multiMoreOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
                  </PressableScale>
                ) : null}
                {multiMore && multiMoreOpen ? (
                  <View style={styles.multiMoreList}>
                    {multiUnreadable.map((label) => (
                      <Text key={label} style={styles.multiMoreItem} numberOfLines={1}>· {label}</Text>
                    ))}
                    <Text style={styles.multiMoreHint}>
                      {multiUnreadable.length
                        ? '이름·주소를 읽지 못했어요'
                        : '일부 이름을 읽지 못했어요'}
                    </Text>
                  </View>
                ) : null}
              </View>
              {multiItems.map((item, index) => {
                const on = Boolean(multiSelected[index]);
                return (
                  <View key={`${item.draft.name}:${index}`}>
                    {/* 12차 D: 글에 없는 같은 주소 후보는 본 목록과 섞지 않고 따로 묶는다(기본 체크 해제). */}
                    {index === multiMainCount && multiMainCount > 0 ? (
                      <View style={styles.multiGroupHead}>
                        <Text style={styles.multiGroupTitle}>같은 주소의 다른 가게</Text>
                        <Text style={styles.multiGroupHint}>글에는 없는 곳이에요. 필요할 때만 체크해 주세요.</Text>
                      </View>
                    ) : null}
                    <PressableScale accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }} accessibilityLabel={item.draft.name}
                      onPress={() => {
                        // 체크를 바꾸면 "저장된 핀" 목록도 달라지므로 폴더 재시도 상태를 버린다.
                        setMultiSaved(null);
                        setMultiSelected((current) => ({ ...current, [index]: !on }));
                      }}
                      style={[styles.multiRow, on ? styles.multiRowOn : null]}>
                      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20}
                        color={on ? colors.accent : colors.inkFaint} />
                      <View style={styles.multiText}>
                        <Text style={styles.multiName} numberOfLines={1}>{item.draft.name}</Text>
                        <Text style={styles.multiMeta} numberOfLines={1}>
                          {[item.draft.region, item.draft.address].filter(Boolean).join(' · ') || '위치 확인 필요'}
                        </Text>
                      </View>
                    </PressableScale>
                  </View>
                );
              })}
              {multiError ? <Text accessibilityLiveRegion="polite" style={styles.errorInline}>{multiError}</Text> : null}
              <Button label={multiSaved ? folderRetryLabel(multiSaved) : `선택한 ${Object.values(multiSelected).filter(Boolean).length}곳 담기`}
                loading={multiBusy} onPress={() => void saveMulti()} />
              <Button label="취소" variant="ghost" size="sm" disabled={multiBusy}
                onPress={() => {
                  setMultiItems(null);
                  setMultiSaved(null);
                  setMultiError(null);
                  setMultiUnreadable([]);
                  setMultiMoreOpen(false);
                }} />
            </View>
          ) : (
            <View style={styles.multiTrigger}>
              <Button label="이 글에서 여러 곳 담기" icon="list-outline" variant="secondary"
                loading={multiBusy} onPress={() => void openMulti()} />
              {multiError ? <Text accessibilityLiveRegion="polite" style={styles.errorInline}>{multiError}</Text> : null}
            </View>
          )
        ) : null}

        {compactReview && !multiOpen && coords.state === 'ok' ? (
          <FadeView style={[styles.card, styles.savedCard]} replayKey={values.name}>
            <View style={styles.savedTop}>
              <View style={[styles.savedMark, styles.foundMark]}>
                <Ionicons name="checkmark" size={20} color={colors.mintDeep} />
              </View>
              <View style={styles.savedText}>
                <Text style={styles.savedTitle}>장소를 찾았어요</Text>
                <Text style={styles.savedName}>{values.name}</Text>
                <Text style={styles.savedMeta}>{values.address || values.region}</Text>
              </View>
            </View>
            <CoordinatePreviewMap lat={coords.lat} lng={coords.lng} label={values.name} accuracy={values.coordAccuracy} height={shortScreen ? 124 : 154} highlight />
            <SourcePostCard url={payloadUrl} platform={platform} tone="white" compact />
            <Button label="장소 정보 수정" variant="ghost" size="sm" onPress={() => setEditReview(true)} />
          </FadeView>
        ) : null}

        {/* 동명이점·여러 후보: 주소와 지도 미리보기로 고른다. */}
        {!savedPlace && !failed && reviewMessage ? <Text style={styles.sectionHint}>{reviewMessage}</Text> : null}
        {!savedPlace && !captionOpen && visibleOptions.length > 0 ? (
          <View style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>어느 곳인가요?</Text>
              <Text style={styles.sectionHint}>
                가게 이름과 동네·주소를 보고 원하는 곳을 골라 주세요.
              </Text>
            </View>
            {visibleOptions.map((option) => {
              const on = option.key === selectedOptionKey;
              return (
                <PressableScale
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${option.name} ${option.address ?? option.region ?? ''} ${option.precision === 'exact' && option.address && singleLocatedCandidate([option]) ? '선택하여 저장' : '위치 확인'}`}
                  disabled={saving}
                  onPress={() => chooseCandidate(option)}
                  style={[styles.option, on ? styles.optionOn : null]}
                >
                  <View style={styles.optionText}>
                    <Text style={styles.optionName}>{option.name}</Text>
                    <Text style={styles.optionMeta}>
                      {[
                        option.address || option.region,
                        option.origin === 'extract' ? '원문 후보' : option.precision === 'exact' ? null : '위치 확인 필요',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  {on ? (
                    <Pop trigger={`${selectedOptionKey}`} animated={candidateFeedback.animated}>
                      <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
                    </Pop>
                  ) : null}
                </PressableScale>
              );
            })}
          </View>
        ) : null}

        {manualEntry && !savedPlace ? (
          <View style={styles.card}>
            {blockedInstagram ? (
              <View style={styles.blockedNotice}>
                <Ionicons name="lock-closed-outline" size={20} color={colors.inkSoft} accessible={false} />
                <Text style={styles.blockedNoticeText}>{INSTAGRAM_BLOCKED_MESSAGE}</Text>
              </View>
            ) : failed && reviewMessage ? (
              <Text style={styles.sectionHint}>{reviewMessage}</Text>
            ) : null}
            {searching || saving || searchMessage ? <OperationStatus kind="search"
              phase={saving ? 'saving' : searching ? 'working' : searchMessage && searchItems === null ? 'error' : 'ready'}
              detail={!saving && !searching ? searchMessage ?? undefined : undefined} compact /> : null}
            <View style={styles.searchRow}>
              <TextInput value={searchQuery} onChangeText={editSearchQuery}
                placeholder={blockedInstagram ? INSTAGRAM_BLOCKED_PLACEHOLDER : '가게명이나 주소로 검색'}
                placeholderTextColor={colors.inkFaint}
                style={styles.searchInput} autoCorrect={false} autoFocus={blockedInstagram}
                returnKeyType="search" onSubmitEditing={() => void searchPlace(searchQuery)} accessibilityLabel={blockedInstagram ? '가게 이름으로 찾기' : '직접 장소 검색어'} />
              <Button label="찾기" onPress={() => void searchPlace(searchQuery)} loading={searching} size="sm" disabled={!searchQuery.trim()} />
            </View>
            {options.filter((option) => option.origin === 'search').map((option) => (
              <PressableScale key={option.key} accessibilityRole="button"
                accessibilityLabel={`${option.name} ${option.address || option.region || ''} 선택`}
                accessibilityState={{ selected: option.key === selectedOptionKey }}
                disabled={saving} onPress={() => chooseCandidate(option)} style={[styles.option, option.key === selectedOptionKey ? styles.optionOn : null]}>
                <View style={styles.optionText}>
                  <Text style={styles.optionName}>{option.name}</Text>
                  <Text style={styles.optionMeta}>{option.address || option.region || '주소를 확인해 주세요'}</Text>
                  {failed && option.precision !== 'exact' ? <Text style={styles.optionMeta}>정확한 위치 확인 필요</Text> : null}
                </View>
                {option.key === selectedOptionKey ? (
                  <Pop trigger={option.key} animated={candidateFeedback.animated}>
                    <Ionicons name="checkmark-circle" size={20} color={colors.accent} />
                  </Pop>
                ) : null}
              </PressableScale>
            ))}
            {failedLookup ? (
              <PressableScale accessibilityRole="button" accessibilityState={{ expanded: recoveryOptionsOpen }}
                onPress={() => setRecoveryOptionsOpen(!recoveryOptionsOpen)} style={styles.recoveryToggle}>
                <Text style={styles.recoveryLabel}>다른 방법</Text>
                <Ionicons name={recoveryOptionsOpen ? 'chevron-up' : 'chevron-down'} color={colors.inkSoft} size={16} />
              </PressableScale>
            ) : null}
            {!failedLookup || recoveryOptionsOpen ? (
              <FadeView style={styles.inlineActions} rise={3}>
                <Button label="게시물 설명 추가" onPress={() => { setManualEntry(false); setCaptionOpen(true); }} size="sm" variant="ghost" />
                {state.stage === 'error' ? <Button label="링크 다시 분석" onPress={onRetry} size="sm" variant="ghost" /> : null}
              </FadeView>
            ) : null}
          </View>
        ) : null}

        {failedLookup && (recoveryOptionsOpen || captionOpen) ? <SourcePostCard url={payloadUrl} platform={platform} compact /> : null}

        {state.stage === 'extracting' ? (
          <FadeView replayKey="extracting">
           <View style={styles.card}>
            <OperationStatus kind="link" phase="working" detail="분석을 시작했어요. 닫아도 계속 찾아요." />
            {slow ? <Text style={styles.elapsed}>{elapsedLabel(elapsedMs)}</Text> : null}
            {/* 12차 S2: 권한 창을 먼저 띄우지 않는다. 첫 공유일 때만 **왜 필요한지** 한 줄과 함께
                묻고, 두 번째 공유부터는 예전처럼 작은 버튼만 둔다. */}
            {alertContextPrompt && alertPermission === 'undetermined' && onEnableAlerts ? (
              <View style={styles.alertPrompt}>
                <Text style={styles.alertPromptTitle}>결과를 알려 드릴까요?</Text>
                <Text style={styles.alertPromptBody}>
                  앱을 열지 않아도 ‘담았어요’와 ‘확인해 주세요’ 두 가지만 알림으로 보내요.
                </Text>
                <View style={styles.inlineActions}>
                  <Button
                    label="알림 받기"
                    onPress={() => {
                      void onEnableAlerts();
                      onDismissAlertPrompt?.();
                    }}
                    size="sm"
                    icon="notifications-outline"
                  />
                  <Button label="나중에" onPress={() => onDismissAlertPrompt?.()} size="sm" variant="ghost" />
                </View>
              </View>
            ) : alertPermission === 'undetermined' && onEnableAlerts ? (
              <Button label="결과 알림 받기" onPress={() => void onEnableAlerts()} size="sm" variant="secondary" icon="notifications-outline" />
            ) : null}
            {alertPermission === 'denied' ? <Text style={styles.sectionHint}>알림이 꺼져 있어도 결과함에서 이어서 확인할 수 있어요.</Text> : null}
            {slow ? <Text style={styles.slowHint}>조금 더 걸리고 있어요</Text> : null}
            <View style={styles.inlineActions}>
              {onCancelExtract ? (
                <Button label="분석 취소" onPress={onCancelExtract} size="sm" variant="ghost" icon="close" />
              ) : null}
              <Button
                label="캡션으로 직접 입력"
                onPress={() => {
                  setCaptionOpen(true);
                  if (onCancelExtract) onCancelExtract();
                }}
                size="sm"
                variant="ghost"
                icon="create-outline"
              />
            </View>
           </View>
          </FadeView>
        ) : null}

        {!manualEntry && state.stage === 'canceled' ? (
          <FadeView replayKey="canceled">
           <View style={styles.card}>
            <View style={styles.inlineHead}>
              <View style={[styles.savedMark, styles.pausedMark]}>
                <Ionicons name="pause" size={20} color={colors.inkSoft} />
              </View>
              <View style={styles.flex1}>
                <Text style={styles.sectionTitle}>분석을 멈췄어요</Text>
                <Text style={styles.sectionHint}>
                  {state.message ?? '링크와 캡션은 그대로 두었어요.'} 같은 링크로 다시 시도하거나 캡션을 넣어 주세요.
                </Text>
              </View>
            </View>
            <View style={styles.inlineActions}>
              <Button label="다시 시도" onPress={onRetry} size="sm" icon="refresh" variant="secondary" />
              <Button label="캡션 입력" onPress={() => setCaptionOpen(true)} size="sm" variant="ghost" />
              <Button label="직접 검색" onPress={() => { setManualEntry(true); setCaptionOpen(false); }} size="sm" variant="ghost" icon="search" />
            </View>
           </View>
          </FadeView>
        ) : null}

        {!savedPlace && !compactReview && !manualEntry && (captionNudge || captionOpen) ? (
          <View style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>
                {state.needsCaption ? '장소를 저장하지 못했어요' : captionNudge ? '캡션도 넣으면 더 정확해요' : '캡션을 붙여넣어 주세요'}
              </Text>
              <Text style={styles.sectionHint}>
                {state.needsCaption ? '링크에서 위치를 확인하지 못했어요. 장소를 직접 찾거나 게시물 설명을 더해 다시 찾아보세요.'
                  : '게시물 설명에 가게 이름이나 주소가 있으면 붙여넣어 주세요.'}
              </Text>
            </View>
            <TextInput
              value={caption}
              onChangeText={setCaption}
              placeholder={'성수동 어니언 성수\n팡도르 7,000원 #데이트'}
              placeholderTextColor={colors.inkFaint}
              multiline
              style={styles.captionInput}
              accessibilityLabel="캡션 입력"
            />
            <Button
              label={captionNudge ? '캡션 넣고 다시 추출' : '이 캡션으로 다시 추출'}
              onPress={() => {
                setCaptionOpen(false);
                onRetryWithCaption(caption);
              }}
              variant="secondary"
              size="sm"
              icon="refresh-outline"
              disabled={caption.trim().length === 0}
            />
            <Button label="직접 장소 검색" onPress={() => { setManualEntry(true); setCaptionOpen(false); }} size="sm" variant="ghost" icon="search" />
          </View>
        ) : null}

        {showDraft && !savedPlace && !compactReview ? (
          <>
            {!manualEntry ? <OperationStatus kind="link" phase={saving ? 'saving' : 'ready'} compact /> : null}
            {/* 핵심 카드: ① 상호명 ② 동네·주소 ③ 미니 지도 ④ 원본 출처 */}
            <View style={styles.card}>
              <View style={styles.sectionHead}>
                <View style={styles.coreHeadRow}>
                  <Text style={styles.sectionTitle}>확인한 장소</Text>
                  <EvidenceBadge state={fieldEvidence(Boolean(values.name.trim()) && coords.state === 'ok', review.size > 0 || values.coordAccuracy === 'approx')}
                    label={!values.name.trim() || coords.state !== 'ok' ? '위치 확인 필요' : review.size > 0 || values.coordAccuracy === 'approx' ? '일부 확인 필요' : '확인됨'} />
                </View>
                {reviewSummary([...review]) ? (
                  // 13차 P1-3: 설명문은 한 줄로 줄인다(항목 옆 배지가 이미 알려 준다).
                  <Text style={styles.sectionHint} numberOfLines={1}>{reviewSummary([...review])}</Text>
                ) : (
                  <Text style={styles.sectionHint}>{manualEntry ? '직접 고른 장소예요' : '링크에서 찾은 내용이에요'}</Text>
                )}
              </View>

              <Field
                label="상호명 *"
                value={values.name}
                onChangeText={(text) => update('name', text)}
                placeholder="예) 어니언 성수"
                needsReview={isReview('name')}
                evidence={evidenceFor('name', values.name.trim().length > 0)}
                error={fieldErrors.name ?? null}
                maxLength={60}
              />

              <Field
                label="동네"
                value={values.region}
                onChangeText={(text) => update('region', text)}
                placeholder="예) 성수동"
                needsReview={isReview('region')}
                evidence={evidenceFor('region', values.region.trim().length > 0)}
                error={fieldErrors.region ?? null}
                maxLength={40}
              />

              {/* 12차 E: 주소는 두 줄까지 보여 주고, 옆의 '위치 다시 찾기' 버튼에 밀려 잘리지 않게
                  한 줄을 다 쓴다(전에는 동네와 반씩 나눠 써서 주소와 버튼이 함께 잘렸다). */}
              <Field
                label="주소"
                value={values.address}
                onChangeText={(text) => update('address', text)}
                placeholder="도로명 주소"
                needsReview={isReview('address')}
                evidence={evidenceFor('address', values.address.trim().length > 0)}
                error={fieldErrors.address ?? null}
                maxLength={120}
                multiline
                numberOfLines={2}
              />
              {/* 12차 B: 사진에 적힌 주소와 지도에서 찾은 주소가 다를 때 한 번 탭으로 고른다.
                  기본 선택은 **사진에 적힌 주소**(사용자가 공유한 화면이 근거). */}
              {addressCandidate && addressCandidate !== values.address.trim() ? (
                <View style={styles.addressChoice} accessibilityLabel="주소 고르기">
                  <Text style={styles.addressChoiceLabel}>주소가 둘로 보여요</Text>
                  <View style={styles.addressChoiceRow}>
                    {/* 13차 P1-1: 라벨만으로는 비교가 안 된다 — 칩 안에 실제 주소를 그대로 보여 준다. */}
                    <PressableScale
                      accessibilityRole="radio"
                      accessibilityState={{ selected: values.address.trim() === addressFromImage }}
                      accessibilityLabel={`사진에 적힌 주소 ${addressFromImage}`}
                      onPress={() => update('address', addressFromImage)}
                      containerStyle={styles.addressChoiceSlot}
                      style={[styles.addressChoiceChip, values.address.trim() === addressFromImage ? styles.addressChoiceChipOn : null]}
                    >
                      <Text style={styles.addressChoiceTag}>사진에 적힌 주소</Text>
                      <Text style={[styles.addressChoiceText, values.address.trim() === addressFromImage ? styles.addressChoiceTextOn : null]} numberOfLines={2}>
                        {addressFromImage}
                      </Text>
                    </PressableScale>
                    <PressableScale
                      accessibilityRole="radio"
                      accessibilityState={{ selected: values.address.trim() === addressCandidate }}
                      accessibilityLabel={`지도에서 찾은 주소 ${addressCandidate}`}
                      onPress={() => update('address', addressCandidate)}
                      containerStyle={styles.addressChoiceSlot}
                      style={[styles.addressChoiceChip, values.address.trim() === addressCandidate ? styles.addressChoiceChipOn : null]}
                    >
                      <Text style={styles.addressChoiceTag}>지도에서 찾은 주소</Text>
                      <Text style={[styles.addressChoiceText, values.address.trim() === addressCandidate ? styles.addressChoiceTextOn : null]} numberOfLines={2}>
                        {addressCandidate}
                      </Text>
                    </PressableScale>
                  </View>
                </View>
              ) : null}

              <CoordinatePreviewMap
                lat={coords.lat}
                lng={coords.lng}
                label={values.name}
                accuracy={values.coordAccuracy}
                height={128}
                emptyAction={
                  <Button
                    label="후보 위치 다시 찾기"
                    onPress={() => {
                      setSearchNotice({ text: '가게명으로 검색해 위치를 골라 주세요.', auto: false });
                      void searchPlace(searchQuery);
                    }}
                    size="sm"
                    variant="secondary"
                    icon="search"
                  />
                }
              />

              {!manualEntry ? <View style={styles.searchRow}>
                <TextInput
                  value={searchQuery}
                  onChangeText={editSearchQuery}
                  placeholder="가게명이나 주소로 검색"
                  placeholderTextColor={colors.inkFaint}
                  style={styles.searchInput}
                  autoCorrect={false}
                  onSubmitEditing={() => void searchPlace(searchQuery)}
                  returnKeyType="search"
                  accessibilityLabel="장소 검색어"
                />
                <Button
                  label={searching ? '찾는 중' : '위치 다시 찾기'}
                  onPress={() => void searchPlace(searchQuery)}
                  size="sm"
                  variant="secondary"
                  loading={searching}
                />
              </View> : null}
              {!manualEntry && searchMessage ? <Text style={styles.sectionHint}>{searchMessage}</Text> : null}
              {coords.state === 'none' ? (
                <Text style={styles.locationWarn}>
                  위치를 확인해 주세요
                </Text>
              ) : null}

              {payloadUrl ? (
                <SourcePostCard url={payloadUrl} platform={platform} tone="white" compact />
              ) : (
                <Text style={styles.sectionHint}>캡션만으로 만든 초안</Text>
              )}
            </View>

            {/* 5차 C: 서버 경고문은 접힌 `세부 정보` 안에만 있어서, 저장 화면에서는 왜 위치가 비었는지
                알 수 없었다. 접힌 상태에서도 읽히게 카드 바로 아래에 같은 문장을 보여 준다.
                8차 C A-6 후속: 사용자가 관련 칸을 직접 고치면 그 경고는 접힌 화면에서 빼고
                펼친 상세 영역에만 남긴다(고친 값 옆에 경고가 그대로 서 있지 않게). */}
            {shownWarnings.length > 0 && inlineWarningsVisible(detailsOpen, manualEntry, shownWarnings, baseline, values) ? (
              <View style={styles.warningsInline} accessibilityLiveRegion="polite">
                <Ionicons name="information-circle-outline" size={16} color={colors.accent} />
                <View style={styles.warningsInlineText}>
                  {shownWarnings.slice(0, 2).map((warning) => (
                    <Text key={warning} style={styles.warning}>{warning}</Text>
                  ))}
                  {shownWarnings.length > 2 ? (
                    <Text style={styles.warning}>외 {shownWarnings.length - 2}개는 세부 정보에서 모두 볼 수 있어요.</Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* AI 핵심 요약(Central Save): 추천 메뉴·분위기·방문 팁 + 메모로 저장 */}
            {!manualEntry && state.extract?.draft.ai_summary ? (
              <AISummaryCard
                summary={state.extract.draft.ai_summary}
                onSaveAsNote={saveSummaryAsNote}
                noteSaved={Boolean(values.note.trim()) && values.note.trim() === summaryToNote(state.extract.draft.ai_summary)}
              />
            ) : null}

            {/* 중복: 기존 저장 기록 카드 */}
            {duplicate ? (
              <FadeView replayKey={duplicate.place.id}>
              <View style={[styles.card, styles.duplicateCard]}>
                <Text style={styles.duplicateTitle}>이미 저장한 장소예요</Text>
                <Text style={styles.duplicateBody}>{describeDuplicate(duplicate)}</Text>
                <View style={styles.duplicateRecord}>
                  <Text style={styles.duplicateName}>{duplicate.place.name}</Text>
                  <Text style={styles.duplicateMeta} numberOfLines={2}>
                    {[duplicate.place.region, duplicate.place.address].filter(Boolean).join(' · ') || '주소 없음'}
                  </Text>
                  <Text style={styles.duplicateMeta}>
                    {new Date(duplicate.place.created_at).toLocaleDateString('ko-KR')} 저장
                    {duplicate.place.note ? ` · 메모: ${duplicate.place.note.slice(0, 40)}` : ''}
                  </Text>
                </View>
                <View style={styles.duplicateActions}>
                  <Button
                    label="기존 기록 보기"
                    onPress={() => onSaved(duplicate.place)}
                    size="sm"
                    icon="document-text-outline"
                  />
                  <Button
                    label={attaching ? '추가하는 중' : '링크·메모 추가'}
                    onPress={() => void attachToExisting()}
                    size="sm"
                    variant="secondary"
                    loading={attaching}
                    icon="add-circle-outline"
                  />
                  {chosenFolderId ? (
                    <Button
                      label={folderAdding ? '담는 중' : `${chosenFolder?.title ?? '고른 폴더'}에 담기`}
                      onPress={() => void addDuplicateToFolder()}
                      size="sm"
                      variant="secondary"
                      loading={folderAdding}
                      icon="folder-outline"
                    />
                  ) : null}
                  <Button
                    label="새 장소로 별도 저장"
                    onPress={() => {
                      setDuplicateFromServer(null);
                      setDuplicateDismissed(true);
                      say('같은 곳이어도 새 장소로 따로 저장할게요.', 'info');
                    }}
                    size="sm"
                    variant="ghost"
                  />
                </View>
                {attachedPlace ? (
                  <Text style={styles.attachedNote}>
                    기존 기록에 반영했어요 · {attachedPlace.name}
                    {attachedPlace.note ? ` · ${attachedPlace.note.slice(0, 40)}` : ''}
                  </Text>
                ) : null}
              </View>
              </FadeView>
            ) : null}

            {/* 부가 정보 접기 */}
            <View style={styles.card}>
              <PressableScale
                accessibilityRole="button"
                accessibilityState={{ expanded: detailsOpen }}
                accessibilityLabel="세부 정보와 메모 편집 펼치기"
                onPress={() => setDetailsOpen((open) => !open)}
                style={styles.detailToggle}
              >
                <View style={styles.flex1}>
                  <Text style={styles.sectionTitle}>세부 정보 · 메모 편집</Text>
                  <Text style={styles.sectionHint}>
                    카테고리·대표 메뉴·한줄 소개·메모·태그·위치 직접 입력
                  </Text>
                </View>
                <Ionicons name={detailsOpen ? 'chevron-up' : 'chevron-down'} size={20} color={colors.inkSoft} />
              </PressableScale>

              {detailsOpen ? (
                <View style={styles.detailBody}>
                  <Text style={styles.label}>카테고리</Text>
                  <View style={styles.categoryRow}>
                    {CATEGORIES.map((category: Category) => {
                      const on = values.category === category;
                      return (
                        <PressableScale
                          key={category}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                          onPress={() => update('category', category)}
                          style={[styles.categoryChip, on ? styles.categoryChipOn : null]}
                        >
                          <Text style={[styles.categoryText, on ? styles.categoryTextOn : null]}>{category}</Text>
                        </PressableScale>
                      );
                    })}
                  </View>
                  {categoryDetailText(state.extract?.draft.category, values.category, state.extract?.draft.category_detail) ? (
                    <Text style={styles.sectionHint}>
                      {categoryDetailText(state.extract?.draft.category, values.category, state.extract?.draft.category_detail)}
                    </Text>
                  ) : null}

                  <Field
                    label="가까운 역"
                    value={values.station}
                    onChangeText={(text) => update('station', text)}
                    placeholder="2호선 성수역 3번 출구"
                    maxLength={60}
                  />
                  <Field
                    label="한줄 소개"
                    value={values.summary}
                    onChangeText={(text) => update('summary', text)}
                    placeholder="이 곳을 한 문장으로"
                    multiline
                    maxLength={200}
                    error={fieldErrors.summary ?? null}
                  />
                  <Field
                    label="대표 메뉴 (한 줄에 하나)"
                    value={values.menusText}
                    onChangeText={(text) => update('menusText', text)}
                    placeholder={MENU_PLACEHOLDER}
                    multiline
                    hint={menuFieldHint(values.menusText, menusUnread)}
                  />
                  <PhotoMemoField
                    photos={[]}
                    pending={pendingPhotos}
                    baseUrl={api.baseUrl}
                    note={values.note}
                    onChangeNote={(text) => update('note', text)}
                    showNote={false}
                    onAdd={() => void addPendingPhoto()}
                    onRemovePending={(index) => setPendingPhotos((current) => current.filter((_, i) => i !== index))}
                    picking={pickingPhoto}
                    addDisabled={Boolean(savedPlace)}
                    hint={photoNotice}
                  />
                  <Field
                    label="메모"
                    value={values.note}
                    onChangeText={(text) => update('note', text)}
                    placeholder="주말엔 웨이팅 길어요"
                    multiline
                    maxLength={200}
                    error={fieldErrors.note ?? null}
                  />

                  <Text style={styles.label}>태그 (자유 태그, 최대 {MAX_TAGS}개)</Text>
                  <TagEditor
                    vocabulary={vocab}
                    selected={values.tags}
                    onChange={setTags}
                    hint={`${values.tags.length}/${MAX_TAGS}`}
                  />

                  {/* 9차 D: 위도·경도 숫자칸은 기본 접힘. 위치 확인이 필요할 때만 자동으로 펼친다. */}
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityState={{ expanded: coordEntryExpanded }}
                    accessibilityLabel={coordEntryExpanded ? '위치 직접 입력 접기' : '위치 직접 입력 펼치기'}
                    onPress={() => setCoordEntryToggled(!coordEntryExpanded)}
                    style={styles.coordToggle}
                  >
                    <Ionicons name="navigate-outline" size={16} color={colors.inkSoft} />
                    <Text style={styles.coordToggleText}>위치 직접 입력</Text>
                    <Ionicons name={coordEntryExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkSoft} />
                  </PressableScale>
                  {coordEntryExpanded ? (
                    <>
                      <View style={styles.row2}>
                        <View style={styles.flex1}>
                          <Field
                            label="위도"
                            value={values.latText}
                            onChangeText={(text) => {
                              update('latText', text);
                              update('coordAccuracy', 'manual');
                            }}
                            placeholder="37.5445"
                            keyboardType="numbers-and-punctuation"
                            needsReview={isReview('coords')}
                            evidence={coordBadges.lat}
                          />
                        </View>
                        <View style={styles.flex1}>
                          <Field
                            label="경도"
                            value={values.lngText}
                            onChangeText={(text) => {
                              update('lngText', text);
                              update('coordAccuracy', 'manual');
                            }}
                            placeholder="127.0557"
                            keyboardType="numbers-and-punctuation"
                            needsReview={false}
                            evidence={null}
                          />
                        </View>
                      </View>
                      {fieldErrors.coords || coords.message ? (
                        <Text style={styles.errorInline}>{fieldErrors.coords ?? coords.message}</Text>
                      ) : null}
                    </>
                  ) : null}
                  <Text style={styles.sectionHint}>
                    {coordEntryExpanded
                      ? values.coordAccuracy === 'exact'
                        ? '가게 위치를 찾았어요.'
                        : values.coordAccuracy === 'approx'
                          ? '동네 중심 위치예요'
                          : values.latText || values.lngText
                            ? '직접 입력한 위치예요.'
                            : '위치를 정해 주세요'
                      : coordinateSummary(values.latText, values.lngText, values.coordAccuracy)}
                  </Text>
                </View>
              ) : null}
            </View>

            {detailsOpen && shownWarnings.length ? (
              <View style={styles.warningsBox}>
                {/* 13차 P1-3: 초안 때의 기술 설명 문구는 뺐다(경고 목록만 남긴다). */}
                {shownWarnings.map((warning) => (
                  <Text key={warning} style={styles.warning}>
                    · {warning}
                  </Text>
                ))}
              </View>
            ) : null}

            {/* 12차 E: 확인률 %·이름 출처 같은 기술 표현은 빼고, 지금 무엇을 보면 되는지만 남긴다. */}
            {detailsOpen && !manualEntry && state.extract && review.size > 0 ? (
              <Text style={styles.sectionHint}>
                확인 필요 {review.size}곳은 색과 글자로 함께 표시했어요. 고친 값은 그대로 저장돼요.
              </Text>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {(showFooterActions || multiOpen || notice) ? <View style={[styles.footer, { paddingHorizontal: gutter, paddingBottom: insets.bottom + spacing.sm + keyboardPad }]}>
        {notice ? (
          <FadeView replayKey={notice.text} rise={2}>
            <Text
              style={[styles.notice, notice.tone === 'error' ? styles.noticeError : notice.tone === 'warn' ? styles.noticeWarn : null]}
              accessibilityLiveRegion="polite"
            >
              {notice.text}
            </Text>
          </FadeView>
        ) : null}
        {multiOpen ? (
          // 13차 P1-2: 다중 선택 중 고정 푸터는 '선택한 N곳 담기' 하나만 둔다(단일 저장 CTA와 경쟁 금지).
          <Button
            label={multiSaved ? folderRetryLabel(multiSaved) : `선택한 ${Object.values(multiSelected).filter(Boolean).length}곳 담기`}
            onPress={() => void saveMulti()}
            fullWidth
            variant="honey"
            icon="bookmark-outline"
            loading={multiBusy}
            disabled={multiBusy}
          />
        ) : null}
        {showFooterActions ? (
          <>
            {/* 2026-12-17 AI 테스터(지은): 저장 완료 화면에서 '폴더에 담기·되돌리기·계속 저장하기'가
                긴 스크롤 아래에 묻혀 있고, 그 자리를 누르면 고정된 '지도에서 보기'가 눌렸다.
                같은 행동을 고정 푸터에 옮겨 스크롤과 무관하게 늘 보이고 늘 눌리게 한다. */}
            {savedPlace ? (
              <View style={styles.footerActions}>
                <Button label="폴더에 담기" onPress={() => void chooseSavedFolder()} size="sm" variant="ghost" icon="folder-open-outline" disabled={folderBusy} />
                {state.extract?.auto_save !== 'existing' ? <Button
                  label={undoing ? '되돌리는 중' : '방금 저장 되돌리기'}
                  onPress={() => void undo()}
                  size="sm"
                  variant="secondary"
                  icon="arrow-undo-outline"
                  loading={undoing}
                /> : null}
                {onContinue ? (
                  <Button label="계속 저장하기" onPress={onContinue} size="sm" variant="ghost" icon="add" />
                ) : null}
              </View>
            ) : null}
            <Button
              label={
                savedPlace
                  ? '지도에서 보기'
                  : state.stage === 'extracting'
                    ? '닫고 나중에 확인'
                    : !state.extract && !manualEntry
                      ? '캡션으로 초안 만들기'
                      : coords.state !== 'ok' || (failed && values.coordAccuracy !== 'exact')
                        ? '위치를 먼저 확인'
                        : duplicate
                          ? '이미 저장한 장소'
                          : SAVE_LABELS.save
              }
              onPress={() => {
                if (savedPlace) onSaved(savedPlace);
                else if (state.stage === 'extracting') onDismiss();
                else void save();
              }}
              fullWidth
              variant="honey"
              loading={saving}
              disabled={searching || (manualEntry && failed && !hasRecoveryLocation)}
              icon={savedPlace ? 'map-outline' : state.stage === 'extracting' ? 'file-tray-outline' : coords.state !== 'ok' ? 'location-outline' : 'pin'}
            />
          </>
        ) : null}
        {!savedPlace && showDraft && coords.state !== 'ok' ? (
          <>
            <Text style={styles.footerHint}>
              위치가 확인되면 저장 버튼이 “내 지도에 저장”으로 바뀌어요. 위 후보에서 고르거나 세부 정보에 위치를 넣어 주세요.
            </Text>
            {coords.state === 'none' && !duplicate && values.name.trim() && !(manualEntry && failed && !hasRecoveryLocation) ? (
              <Button
                label="위치 없이 일단 저장"
                onPress={() => void save(undefined, { allowNoLocation: true })}
                fullWidth
                variant="secondary"
                icon="bookmark-outline"
                loading={saving}
                disabled={saving}
              />
            ) : null}
          </>
        ) : null}
      </View> : null}
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flex: 1 },
  header: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    backgroundColor: colors.bg,
  },
  headerText: { flex: 1, gap: 2, alignItems: 'center' },
  title: { ...typography.title, color: colors.ink, textAlign: 'center' },
  titleCompact: { ...typography.heading },
  subtitle: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  // 오른쪽 ✕ 자리와 같은 폭의 빈 칸(제목 중심을 잡는다).
  closeSpacer: { width: touchSize, height: touchSize },
  close: { width: touchSize, height: touchSize, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted },
  body: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingTop: spacing.sm, gap: spacing.md },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card, borderCurve: 'continuous',
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionHead: { gap: 2 },
  // 인스타가 본문을 막았을 때의 안내(잠금 아이콘 + 다음 행동).
  blockedNotice: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm,
    padding: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surface,
  },
  blockedNoticeText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.medium, flex: 1, lineHeight: 20 },
  coreHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sectionTitle: { ...typography.heading, color: colors.ink, fontFamily: fontFamily.medium },
  sectionHint: { ...typography.small, color: colors.inkFaint, fontFamily: fontFamily.regular },
  folderChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  folderChip: {
    minHeight: 40, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.chip, borderCurve: 'continuous', backgroundColor: colors.surface,
  },
  folderChipOn: { backgroundColor: colors.peanutSoft },
  folderChipText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium, flexShrink: 1 },
  folderChipTextOn: { color: colors.accent, fontFamily: fontFamily.bold },
  multiTrigger: { gap: spacing.xs },
  multiRow: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surface,
  },
  multiRowOn: { backgroundColor: colors.peanutSoft },
  multiText: { flex: 1, gap: 1 },
  multiName: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  multiMeta: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sourceText: { ...typography.small, color: colors.inkSoft, flex: 1 },
  captionPreview: { ...typography.small, color: colors.inkFaint, lineHeight: 19 },
  searchingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  searchingText: { flex: 1, gap: 4 },
  searchingTitle: { ...typography.heading, color: colors.ink },
  searchingDetail: { ...typography.small, color: colors.inkSoft, lineHeight: 18 },
  elapsed: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  slowHint: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.regular, lineHeight: 16 },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  recoveryToggle: { minHeight: touchSize, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  recoveryLabel: { ...typography.small, color: colors.inkSoft },
  inlineHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  errorTitle: { ...typography.heading, color: colors.danger },
  errorBody: { ...typography.small, color: colors.ink, lineHeight: 20 },
  errorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  errorInline: { ...typography.caption, color: colors.danger },
  captionInput: {
    minHeight: 96,
    borderRadius: radius.control, borderCurve: 'continuous',
    padding: spacing.lg,
    backgroundColor: colors.surface,
    fontSize: 13,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  row2: { flexDirection: 'row', gap: spacing.sm },
  flex1: { flex: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: {
    flex: 1,
    // 7차 B: 웹(react-native-web)은 flex 항목의 기본 min-width 가 auto 라, 입력칸이 자기 글자 폭
    // 아래로 줄지 않아 같은 줄의 `위치 다시 찾기` 버튼을 화면 밖으로 밀어냈다(카드 안쪽 318px 중
    // 406px). 네이티브 Yoga 는 min-width:auto 가 없어 원래 줄지만, 양쪽에서 같게 보이도록 0 으로 둔다.
    minWidth: 0,
    borderRadius: radius.control, borderCurve: 'continuous',
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  locationWarn: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.medium, lineHeight: 16 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    padding: spacing.md,
    backgroundColor: colors.surface,
  },
  optionOn: { backgroundColor: colors.accentSoft },
  optionText: { flex: 1, gap: 2 },
  optionName: { ...typography.heading, fontSize: 13, color: colors.ink },
  optionMeta: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  duplicateCard: { backgroundColor: colors.accentSoft },
  duplicateTitle: { ...typography.heading, color: colors.accent },
  duplicateBody: { ...typography.small, color: colors.ink, lineHeight: 19 },
  duplicateRecord: {
    backgroundColor: colors.surface,
    borderRadius: radius.control, borderCurve: 'continuous',
    padding: spacing.md,
    gap: 2,
  },
  duplicateName: { ...typography.heading, color: colors.ink },
  duplicateMeta: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
  duplicateActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  attachedNote: { ...typography.caption, color: colors.mint, fontFamily: fontFamily.medium },
  detailToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  detailBody: { gap: spacing.md },
  label: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  categoryChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  categoryChipOn: { backgroundColor: colors.primary },
  categoryText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
  categoryTextOn: { color: colors.onPrimary, fontFamily: fontFamily.medium },
  // 10차 E2(구름이): 노란 작은 글씨가 줄줄이 붙어 읽기 어려웠다. 항목 사이를 띄우고(2→7),
  // 글자를 micro(11)에서 12.5 로 올려 경고 색 대비를 그대로 두고도 읽히게 한다.
  alertPrompt: { gap: 8, paddingVertical: 8 },
  alertPromptTitle: { ...typography.body, color: colors.ink, fontFamily: fontFamily.medium },
  alertPromptBody: { ...typography.small, color: colors.inkSoft },
  multiGroupHead: { gap: 2, marginTop: 8, marginBottom: 2 },
  // 13차 P1-2: `아직 5곳 더 있어요`를 눌러 나머지를 펼치는 줄.
  multiMoreRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  multiMoreText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
  multiMoreAction: { ...typography.small, color: colors.accent, fontFamily: fontFamily.bold },
  multiMoreList: { gap: 2, paddingLeft: 2 },
  multiMoreItem: { ...typography.small, color: colors.inkSoft },
  multiMoreHint: { ...typography.caption, color: colors.inkFaint, marginTop: 2 },
  multiGroupTitle: { ...typography.small, color: colors.ink, fontFamily: fontFamily.medium },
  multiGroupHint: { ...typography.caption, color: colors.inkSoft },
  addressChoice: { gap: 8 },
  addressChoiceLabel: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.medium },
  addressChoiceRow: { flexDirection: 'row', gap: 8 },
  // 13차 P1-1: 칩 폭은 바깥(터치 영역)에 준다 — 긴 주소가 카드 밖으로 밀리지 않는다.
  addressChoiceSlot: { flex: 1, minWidth: 0 },
  addressChoiceChip: {
    flexGrow: 1,
    minHeight: 44,
    justifyContent: 'center',
    gap: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceMuted,
  },
  addressChoiceChipOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  addressChoiceTag: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium },
  addressChoiceText: { ...typography.small, color: colors.inkSoft },
  addressChoiceTextOn: { color: colors.ink, fontFamily: fontFamily.medium },
  warningsBox: { gap: 8, marginTop: 2 },
  // 9차 D: 기록의 성격을 밝히는 한 줄 — 경고 색을 쓰지 않아 경고문과 구분된다.
  warningsNote: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, lineHeight: 16, marginBottom: 4 },
  coordToggle: {
    minHeight: touchSize,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  coordToggleText: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium, flex: 1 },
  warningsInline: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
  },
  warningsInlineText: { flex: 1, gap: 4 },
  warning: { fontSize: 12, color: colors.accent, fontFamily: fontFamily.medium, lineHeight: 18 },
  confidenceRow: { gap: 2, paddingHorizontal: spacing.xs },
  confidenceLabel: { ...typography.caption, color: colors.inkSoft },
  savedCard: { backgroundColor: colors.mintSoft, overflow: 'hidden' },
  shareHero: {
    height: PLACE_HERO_HEIGHT,
    borderRadius: radius.card, borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  shareHeroPhoto: { width: '100%', height: '100%' },
  shareHeroFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  savedMark: {
    width: 40,
    height: 40,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  // 흰 원 + 연한 민트 체크는 다크에서 1.4:1 → 연한 민트 바탕 + 진한 민트 체크.
  foundMark: { backgroundColor: colors.mintSoft },
  pausedMark: { backgroundColor: colors.surfaceMuted },
  savedTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  savedText: { flex: 1, gap: 2 },
  savedTitle: { ...typography.title, color: colors.mintDeep },
  savedName: { ...typography.heading, color: colors.ink },
  savedMeta: { ...typography.small, color: colors.inkSoft },
  // 저장 완료 뒤 고정 푸터의 보조 행동 줄(폴더에 담기·되돌리기·계속 저장하기).
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, justifyContent: 'center' },
  savedSource: { marginTop: -4 },
  milestone: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.peanutSoft,
  },
  milestoneBadge: {
    ...typography.caption,
    color: colors.accent,
    fontFamily: fontFamily.bold,
    backgroundColor: colors.card,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  milestoneText: { ...typography.small, color: colors.accent, fontFamily: fontFamily.bold, flex: 1, minWidth: 160 },
  quickTags: { gap: spacing.sm, paddingTop: spacing.xs },
  quickTitle: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickChip: {
    borderRadius: radius.chip, borderCurve: 'continuous', paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  quickChipOn: { backgroundColor: colors.peanutSoft, borderColor: colors.peanut },
  quickChipText: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.bold },
  quickChipTextOn: { color: colors.accent },
  footer: {
    width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center',
    paddingTop: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  notice: { ...typography.caption, color: colors.inkSoft, lineHeight: 16 },
  noticeWarn: { color: colors.accent },
  noticeError: { color: colors.danger },
  footerHint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
});
