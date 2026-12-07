import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import type { BatchCreateResponse, Category } from '../api/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { OperationStatus } from '../components/OperationStatus';
import { PressableScale } from '../components/PressableScale';
import { TagEditor } from '../components/TagEditor';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { closeCapture } from '../utils/captureClose';
import { confirmAction } from '../utils/confirmAction';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { milestoneForSave, type SaveMilestone } from '../utils/milestones';
import {
  PhotoPickError,
  MAX_CAPTURES,
  loadExpoImagePicker,
  pickCaptureImages,
  type PickedPhoto,
} from '../services/photoPicker';
import { isAiQuotaError } from '../services/aiQuota';
import {
  buildBatchItems,
  captureErrorMessage,
  describeBatchResult,
  describeExtract,
  hasSavableItems,
  reviewItemsFromResponse,
  savableCount,
  type CaptureReviewItem,
} from '../utils/captureBatch';

const CATEGORIES: Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];

export interface CaptureBatchScreenProps {
  api: ApiClient;
  /** 원탭 추천 태그(서버 `GET /api/meta`의 `tags`). */
  tagVocabulary?: string[];
  onClose: () => void;
  /** 저장이 끝났을 때(지도 목록 새로고침). */
  onSaved: (count: number) => void;
  /** 이미 있던 곳(건너뛴 곳)을 지도에서 열어 본다. 없으면 버튼을 숨긴다. */
  onOpenPlace?: (placeId: string) => void;
  /** 오늘 AI 분석 무료 횟수를 다 써서 읽기에 실패했다(광고·광고 제거 시트를 연다). */
  /** 한도에 막혔을 때 호출된다. 넘겨준 함수를 부르면 같은 캡처를 다시 읽는다(F4). */
  onQuotaReached?: (retry: () => void) => void;
}

type Step = 'pick' | 'reading' | 'review' | 'done';

/**
 * 캡처로 담기(Central Save + 피드맵).
 *
 * 사진첩의 스크린샷을 최대 10장 고르면 서버가 장소 후보를 만들고, 카드에서 상호명만 확인해
 * 한 번에 내 지도에 담는다. 담은 곳에는 그 캡처 원본이 사진으로 붙는다.
 */
export function CaptureBatchScreen({ api, tagVocabulary = [], onClose, onSaved, onOpenPlace, onQuotaReached }: CaptureBatchScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('pick');
  // 절대 배치 헤더 높이를 재서 본문 시작 여백을 맞춘다(큰 글씨에서 제목이 커져도 가리지 않게).
  const [headerHeight, setHeaderHeight] = useState(Math.round(insets.top) + 72);
  const [picked, setPicked] = useState<PickedPhoto[]>([]);
  const [reviews, setReviews] = useState<CaptureReviewItem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const [pickNote, setPickNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<BatchCreateResponse | null>(null);
  // 1·5·10·20번째 저장 축하(브랜딩). 한 번에 여러 곳을 담아도 건너뛰지 않는다.
  const [milestone, setMilestone] = useState<SaveMilestone | null>(null);
  // '읽는 중' 요청을 사용자가 끊을 수 있게 한다(닫기·다시 고르기에서도 끊는다).
  const abortRef = useRef<AbortController | null>(null);
  // 서버가 준 후보를 그대로 썼는지 비교하는 기준(카드를 고쳤는지 판단).
  const baselineRef = useRef<string>('');

  const read = useCallback(
    async (photos: PickedPhoto[]) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStep('reading');
      setMessage(null);
      setHasError(false);
      try {
        const response = await api.extractCaptures(
          {
            captures: photos.map((photo) => ({
              data_base64: photo.base64,
              mime: photo.mime,
              width: photo.width,
              height: photo.height,
            })),
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        const items = reviewItemsFromResponse(response, photos);
        baselineRef.current = JSON.stringify(items);
        setReviews(items);
        setMessage(describeExtract(items.length, response.named_count, response.ocr_available));
        setStep('review');
        if (response.ai_limit) {
          // AI 한도에 막혔다: AI 없이 읽은 카드는 그대로 보여 주고, 기존 한도 시트를 띄운다.
          // 읽을 카드가 하나도 없으면 오류처럼 취급해 다시 고르기 화면에 둔다(상호명을 넣으면 저장된다).
          const named = items.some((item) => item.name.trim().length > 0);
          if (!named) setStep('pick');
          onQuotaReached?.(() => void read(photos));
        }
      } catch (error) {
        if (controller.signal.aborted) return; // 사용자가 취소함
        setStep('pick');
        if (isAiQuotaError(error)) {
          // 무료 AI 분석 횟수를 다 썼다: 화면 문구 대신 '광고 보고 +5회 / 광고 제거' 시트를 연다.
          setMessage(null);
          onQuotaReached?.(() => void read(photos));
          return;
        }
        setHasError(true);
        setMessage(captureErrorMessage(error));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [api],
  );

  const pick = useCallback(async () => {
    setMessage(null);
    setHasError(false);
    setPickNote(null);
    try {
      const chosen = await pickCaptureImages(loadExpoImagePicker(), MAX_CAPTURES);
      if (chosen.photos.length === 0) return;
      setPicked(chosen.photos);
      const notes: string[] = [];
      if (chosen.oversized > 0) notes.push(`${chosen.oversized}장은 2MB를 넘어 뺐어요`);
      if (chosen.overLimit > 0) notes.push(`한 번에 ${MAX_CAPTURES}장까지만 담을 수 있어요`);
      setPickNote(notes.length > 0 ? `${notes.join(' · ')}.` : null);
      await read(chosen.photos);
    } catch (error) {
      setStep('pick');
      setHasError(true);
      setMessage(error instanceof PhotoPickError ? error.message : captureErrorMessage(error));
    }
  }, [read]);

  /** '읽고 있어요' 취소: 서버 요청을 실제로 끊고, 고른 캡처는 남겨 두어 바로 다시 읽을 수 있게 한다. */
  const cancelReading = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStep('pick');
    setHasError(false);
    setMessage('읽기를 멈췄어요. 고른 캡처로 다시 읽거나 다른 캡처를 골라 주세요.');
  }, []);

  const patchReview = useCallback((index: number, changes: Partial<CaptureReviewItem>) => {
    setReviews((current) =>
      current.map((item, order) => (order === index ? { ...item, ...changes } : item)),
    );
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    const built = buildBatchItems(reviews, MAX_CAPTURES);
    if (built.items.length === 0) {
      setHasError(true);
      setMessage('상호명을 넣은 카드가 하나는 있어야 담을 수 있어요.');
      return;
    }
    setSaving(true);
    setMessage(null);
    setHasError(false);
    try {
      const response = await api.createPlacesBatch(built.items);
      setResult(response);
      setStep('done');
      setHasError(response.count === 0);
      setMessage(describeBatchResult(response));
      if (response.count > 0) {
        onSaved(response.count);
        setMilestone(null);
        void api
          .getMe()
          .then((me) => setMilestone(milestoneForSave(me.stats.total, response.count)))
          .catch(() => undefined);
      }
    } catch (error) {
      setHasError(true);
      setMessage(captureErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }, [api, onSaved, reviews, saving]);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    baselineRef.current = '';
    setStep('pick');
    setPicked([]);
    setReviews([]);
    setResult(null);
    setMessage(null);
    setHasError(false);
    setPickNote(null);
    setMilestone(null);
  }, []);

  const hasEdits = useMemo(() => JSON.stringify(reviews) !== baselineRef.current, [reviews]);

  /** '다이시 고르기': 고친 카드가 있으면 조용히 버리지 않고 한 번 묻는다. */
  const requestReset = useCallback(() => {
    if (step === 'review' && hasEdits) {
      confirmAction({
        title: '고친 내용을 버릴까요?',
        message: '고른 캡처와 고친 상호명·태그가 사라져요.',
        confirmLabel: '다시 고르기',
        onConfirm: reset,
      });
      return;
    }
    reset();
  }, [hasEdits, reset, step]);

  /**
   * 실제로 닫기: 읽는 중이면 서버 요청을 끊고, **어떤 경우에도 화면을 닫는다**.
   * (예전엔 abort가 먼저 실행돼 취소 쪽 예외가 나면 닫기가 통째로 건너뛰어졌다.)
   */
  const reallyClose = useCallback(() => {
    const controller = abortRef.current;
    abortRef.current = null;
    closeCapture(() => controller?.abort(), onClose);
  }, [onClose]);

  /**
   * X·기기 뒤로가기: 검토 중 고친 카드가 있으면 **조용히 버리지 않고** 한 번 묻는다.
   * (예전엔 닫기만 확인 없이 지나가 상호명·태그를 고친 사람이 그대로 잃었다.)
   */
  const requestClose = useCallback(() => {
    if (step === 'review' && hasEdits) {
      confirmAction({
        title: '고친 내용을 버릴까요?',
        message: '고른 캡처와 고친 상호명·태그가 사라져요.',
        confirmLabel: '나가기',
        onConfirm: reallyClose,
      });
      return;
    }
    reallyClose();
  }, [hasEdits, reallyClose, step]);

  useAndroidBack(requestClose);

  const count = savableCount(reviews);
  const operationPhase = saving
    ? 'saving'
    : step === 'reading'
      ? 'working'
      : step === 'done' && result?.count && result.count > 0
        ? 'saved'
        : hasError
          ? 'error'
          : step === 'pick' ? 'idle' : 'ready';

  return (
    <View style={styles.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
        <ScrollView
          contentContainerStyle={[
            styles.body,
            { paddingTop: headerHeight + 8, paddingBottom: insets.bottom + 150 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
        {step === 'pick' ? (
          <View style={styles.heroCard}>
            <OperationStatus
              kind="capture"
              phase={operationPhase}
              detail={operationPhase === 'error' ? message ?? undefined : undefined}
              compact
            />
            <Text style={styles.heroBody}>
              저장하고 싶은 장소가 담긴 스크린샷을 1~10장 고르면, 상호명·주소 후보를 만들어 드려요.
              담은 곳에는 그 캡처가 사진으로 함께 남아 “왜 저장했는지”가 바로 보여요.
            </Text>
            <Button label={`사진첩에서 캡처 고르기 (최대 ${MAX_CAPTURES}장)`} onPress={() => void pick()} icon="images-outline" />
            {picked.length > 0 ? (
              <Button
                label={`고른 캡처 ${picked.length}장 다시 읽기`}
                onPress={() => void read(picked)}
                variant="secondary"
                icon="refresh"
              />
            ) : null}
            {pickNote ? <Text style={styles.hint}>{pickNote}</Text> : null}
            {message && operationPhase !== 'error' ? <Text style={styles.notice}>{message}</Text> : null}
          </View>
        ) : null}

        {step === 'reading' ? (
          <View style={styles.heroCard}>
            <OperationStatus kind="capture" phase="working" detail={`${picked.length}장을 읽고 있어요.`} compact />
            <Text style={styles.heroBody}>
              캡처에서 장소 단서를 찾는 중이에요. 잠깐만 기다려 주세요.
            </Text>
            <ActivityIndicator color={colors.accent} />
            <Button label="읽기 취소" onPress={cancelReading} variant="secondary" size="sm" icon="close" />
          </View>
        ) : null}

        {step === 'review' ? (
          <>
            <OperationStatus
              kind="capture"
              phase={operationPhase}
              detail={message ?? undefined}
              compact
            />
            {reviews.map((review, index) => (
              <View key={review.key} style={[styles.card, review.included ? null : styles.cardOff]}>
                <View style={styles.cardHead}>
                  {review.preview ? (
                    <Image source={{ uri: review.preview }} style={styles.thumb} accessibilityLabel="고른 캡처" />
                  ) : (
                    <View style={styles.thumbEmpty}>
                      <Ionicons name="image-outline" size={20} color={colors.inkFaint} />
                    </View>
                  )}
                  <View style={styles.cardHeadText}>
                    <Text style={styles.cardIndex}>
                      {index + 1} / {reviews.length}
                      {review.textSource === 'none' ? ' · 글자를 못 읽음' : ' · 후보 찾음'}
                    </Text>
                    <Text style={styles.cardHint} numberOfLines={2}>
                      {review.warnings[0] ?? review.aiSummary?.headline ?? '상호명을 확인해 주세요.'}
                    </Text>
                  </View>
                  <PressableScale hitSlop={8}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: review.included }}
                    accessibilityLabel={`${index + 1}번째 캡처 담기 ${review.included ? '끄기' : '켜기'}`}
                    onPress={() => patchReview(index, { included: !review.included })}
                    style={[styles.check, review.included ? styles.checkOn : null]}
                  >
                    <Ionicons
                      name={review.included ? 'checkmark' : 'add'}
                      size={16}
                      color={review.included ? colors.onPrimary : colors.inkFaint}
                    />
                  </PressableScale>
                </View>

                <Field
                  label="상호명 *"
                  value={review.name}
                  onChangeText={(text) => patchReview(index, { name: text, included: text.trim().length > 0 })}
                  placeholder="캡처 속 가게 이름"
                  maxLength={60}
                />
                <View style={styles.row2}>
                  <View style={styles.flex1}>
                    <Field
                      label="동네"
                      value={review.region}
                      onChangeText={(text) => patchReview(index, { region: text })}
                      placeholder="예) 성수동"
                      maxLength={40}
                    />
                  </View>
                  <View style={styles.flex1}>
                    <Field
                      label="주소"
                      value={review.address}
                      onChangeText={(text) => patchReview(index, { address: text })}
                      placeholder="도로명 주소"
                      maxLength={120}
                    />
                  </View>
                </View>

                <View style={styles.categoryRow}>
                  {CATEGORIES.map((category) => {
                    const on = review.category === category;
                    return (
                      <PressableScale
                        key={category}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        onPress={() => patchReview(index, { category })}
                        style={[styles.categoryChip, on ? styles.categoryChipOn : null]}
                      >
                        <Text style={[styles.categoryText, on ? styles.categoryTextOn : null]}>{category}</Text>
                      </PressableScale>
                    );
                  })}
                </View>

                {review.aiSummary ? (
                  <Text style={styles.aiLine} numberOfLines={2}>
                    ✦ {review.aiSummary.headline}
                  </Text>
                ) : null}

                <TagEditor
                  vocabulary={tagVocabulary}
                  selected={review.tags}
                  onChange={(tags) => patchReview(index, { tags })}
                  hint="태그는 담을 때 함께 저장돼요"
                />
              </View>
            ))}
          </>
        ) : null}

        {step === 'done' && result ? (
          <View style={styles.heroCard}>
            <OperationStatus
              kind="capture"
              phase={operationPhase}
              detail={message ?? describeBatchResult(result)}
              compact
            />
            {milestone ? (
              <View style={styles.milestone} accessibilityLiveRegion="polite">
                <Text style={styles.milestoneBadge}>{milestone.badge}</Text>
                <Text style={styles.milestoneText}>{milestone.message}</Text>
              </View>
            ) : null}
            <Text style={styles.heroBody}>
              {result.count > 0
                ? '담은 곳에는 고른 캡처가 사진으로 붙어 있어요. 지도에서 바로 확인해 보세요.'
                : '이미 담긴 곳이거나 이름이 비어 있었어요. 카드를 고쳐 다시 담을 수 있어요.'}
            </Text>
            {result.created.length > 0 ? (
              <View style={styles.createdList}>
                {result.created.slice(0, 6).map((place) => (
                  <Text key={place.id} style={styles.createdItem} numberOfLines={1}>
                    · {place.name}
                    {place.region ? ` (${place.region})` : ''}
                  </Text>
                ))}
              </View>
            ) : null}
            {result.skipped.length > 0 && onOpenPlace ? (
              <View style={styles.createdList}>
                {result.skipped.slice(0, 6).map((item) => (
                  <PressableScale
                    key={`${item.index}-${item.place_id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`이미 있던 ${item.name} 지도에서 보기`}
                    onPress={() => onOpenPlace(item.place_id)}
                    style={styles.skippedRow}
                  >
                    <Ionicons name="bookmark-outline" size={14} color={colors.inkSoft} />
                    <Text style={styles.skippedText} numberOfLines={1}>
                      {item.name} · 이미 내 지도에 있음
                    </Text>
                    <Text style={styles.skippedAction}>보기</Text>
                  </PressableScale>
                ))}
              </View>
            ) : null}
            {result.failed_count > 0 ? (
              <Text style={styles.hint}>{result.failed[0]?.message ?? '일부 카드는 저장하지 못했어요.'}</Text>
            ) : null}
            <View style={styles.doneActions}>
              <Button label="지도에서 보기" onPress={reallyClose} icon="map-outline" />
              <Button label="더 담기" onPress={reset} variant="secondary" icon="add" />
            </View>
          </View>
        ) : null}
        </ScrollView>

        {step === 'review' ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          {/* 같은 안내를 상태줄(OperationStatus)과 여기서 두 번 보여 주지 않는다(5차 점검). */}
          <Button
            label={saving ? `${count}곳 저장 중` : count > 0 ? `${count}곳 내 지도에 담기` : '상호명을 넣어 주세요'}
            onPress={() => void save()}
            disabled={!hasSavableItems(reviews) || saving}
            loading={saving}
            fullWidth
            icon="pin"
          />
          <PressableScale hitSlop={{ top: 8, bottom: 8 }} accessibilityRole="button" onPress={requestReset} style={styles.textLink}>
            <Text style={styles.textLinkText}>다시 고르기</Text>
          </PressableScale>
        </View>
        ) : null}
      </KeyboardAvoidingView>

      {/*
        닫기 X는 스크롤·키보드 레이어 **위**에 고정한다. 예전엔 스크롤과 같은 흐름의
        36px 버튼이라 상단에서 터치가 스크롤/안전영역에 먹혀 화면이 안 닫혔다.
        box-none 이라 빈 곳은 스크롤을 막지 않고, X만 44px + hitSlop 으로 받는다.
      */}
      <View
        style={[styles.header, { paddingTop: insets.top + spacing.sm }]}
        onLayout={(event) => {
          const next = Math.ceil(event.nativeEvent.layout.height);
          setHeaderHeight((current) => (Math.abs(current - next) > 1 ? next : current));
        }}
        pointerEvents="box-none"
      >
        <View style={styles.headerText} pointerEvents="none">
          <Text style={styles.title}>캡처로 담기</Text>
          <Text style={styles.subtitle}>스크린샷 최대 {MAX_CAPTURES}장을 한 번에</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="캡처로 담기 닫기"
          hitSlop={12}
          onPress={requestClose}
          style={styles.close}
        >
          <Ionicons name="close" size={22} color={colors.inkSoft} />
        </Pressable>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    elevation: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.sm,
    backgroundColor: colors.bg,
  },
  headerText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  body: { padding: spacing.screen, gap: spacing.md },
  heroCard: {
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  heroTitle: { ...typography.subtitle, color: colors.ink, textAlign: 'center' },
  heroBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 20 },
  milestone: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.peanutSoft,
  },
  milestoneBadge: {
    ...typography.micro,
    color: colors.peanutDeep,
    fontWeight: '800',
    backgroundColor: colors.card,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  milestoneText: { ...typography.small, color: colors.peanutDeep, fontWeight: '700' },
  createdList: { alignSelf: 'stretch', gap: 2 },
  createdItem: { ...typography.small, color: colors.ink },
  skippedRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: spacing.xs, borderRadius: radius.sm },
  skippedText: { ...typography.small, color: colors.inkSoft, flex: 1 },
  skippedAction: { ...typography.micro, color: colors.accentDark, fontWeight: '700' },
  doneActions: { alignSelf: 'stretch', gap: spacing.sm },
  card: {
    gap: spacing.md,
    padding: spacing.screen,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  cardOff: { opacity: 0.55 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  thumb: { width: 56, height: 72, borderRadius: radius.md, backgroundColor: colors.surface },
  thumbEmpty: {
    width: 56,
    height: 72,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeadText: { flex: 1, gap: 2 },
  cardIndex: { ...typography.micro, color: colors.inkFaint },
  cardHint: { ...typography.small, color: colors.inkSoft },
  check: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  checkOn: { backgroundColor: colors.primary },
  row2: { flexDirection: 'row', gap: spacing.sm },
  flex1: { flex: 1 },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  categoryChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  categoryChipOn: { backgroundColor: colors.primary },
  categoryText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  categoryTextOn: { color: colors.onPrimary, fontWeight: '700' },
  aiLine: { ...typography.small, color: colors.peanutDeep, fontWeight: '600' },
  notice: { ...typography.small, color: colors.inkSoft, textAlign: 'center' },
  hint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center' },
  error: { ...typography.small, color: colors.danger, textAlign: 'center' },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.md,
    backgroundColor: colors.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  textLink: { minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  textLinkText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
});
