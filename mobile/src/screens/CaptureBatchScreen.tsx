import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { BatchCreateResponse, Category } from '../api/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { PressableScale } from '../components/PressableScale';
import { TagEditor } from '../components/TagEditor';
import { colors, radius, spacing, typography } from '../theme';
import {
  PhotoPickError,
  MAX_CAPTURES,
  loadExpoImagePicker,
  pickCaptureImages,
  type PickedPhoto,
} from '../services/photoPicker';
import {
  buildBatchItems,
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
}

type Step = 'pick' | 'reading' | 'review' | 'done';

/**
 * 캡처로 담기(Central Save + 피드맵).
 *
 * 사진첩의 스크린샷을 최대 10장 고르면 서버가 장소 후보를 만들고, 카드에서 상호명만 확인해
 * 한 번에 내 지도에 담는다. 담은 곳에는 그 캡처 원본이 사진으로 붙는다.
 */
export function CaptureBatchScreen({ api, tagVocabulary = [], onClose, onSaved }: CaptureBatchScreenProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('pick');
  const [picked, setPicked] = useState<PickedPhoto[]>([]);
  const [reviews, setReviews] = useState<CaptureReviewItem[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [pickNote, setPickNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<BatchCreateResponse | null>(null);

  const pick = useCallback(async () => {
    setMessage(null);
    setPickNote(null);
    try {
      const chosen = await pickCaptureImages(loadExpoImagePicker(), MAX_CAPTURES);
      if (chosen.photos.length === 0) return;
      setPicked(chosen.photos);
      const notes: string[] = [];
      if (chosen.oversized > 0) notes.push(`${chosen.oversized}장은 2MB를 넘어 뺐어요`);
      if (chosen.overLimit > 0) notes.push(`한 번에 ${MAX_CAPTURES}장까지만 담을 수 있어요`);
      setPickNote(notes.length > 0 ? `${notes.join(' · ')}.` : null);
      setStep('reading');
      const response = await api.extractCaptures({
        captures: chosen.photos.map((photo) => ({
          data_base64: photo.base64,
          mime: photo.mime,
          width: photo.width,
          height: photo.height,
        })),
      });
      const items = reviewItemsFromResponse(response, chosen.photos);
      setReviews(items);
      setMessage(describeExtract(items.length, response.named_count, response.ocr_available));
      setStep('review');
    } catch (error) {
      setStep('pick');
      setMessage(error instanceof PhotoPickError ? error.message : toUserMessage(error));
    }
  }, [api]);

  const patchReview = useCallback((index: number, changes: Partial<CaptureReviewItem>) => {
    setReviews((current) =>
      current.map((item, order) => (order === index ? { ...item, ...changes } : item)),
    );
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    const built = buildBatchItems(reviews, MAX_CAPTURES);
    if (built.items.length === 0) {
      setMessage('상호명을 넣은 카드가 하나는 있어야 담을 수 있어요.');
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const response = await api.createPlacesBatch(built.items);
      setResult(response);
      setStep('done');
      setMessage(describeBatchResult(response));
      if (response.count > 0) onSaved(response.count);
    } catch (error) {
      setMessage(toUserMessage(error));
    } finally {
      setSaving(false);
    }
  }, [api, onSaved, reviews, saving]);

  const reset = useCallback(() => {
    setStep('pick');
    setPicked([]);
    setReviews([]);
    setResult(null);
    setMessage(null);
    setPickNote(null);
  }, []);

  const count = savableCount(reviews);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.headerText}>
          <Text style={styles.title}>캡처로 담기</Text>
          <Text style={styles.subtitle}>스크린샷 최대 {MAX_CAPTURES}장을 한 번에</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
          <Ionicons name="close" size={20} color={colors.inkSoft} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 150 }]}
        keyboardShouldPersistTaps="handled"
      >
        {step === 'pick' ? (
          <View style={styles.heroCard}>
            <PeanutCharacter state="idle" size={96} animated />
            <Text style={styles.heroTitle}>사진첩의 캡처를 골라 주세요</Text>
            <Text style={styles.heroBody}>
              저장하고 싶은 장소가 담긴 스크린샷을 1~10장 고르면, 상호명·주소 후보를 만들어 드려요.
              담은 곳에는 그 캡처가 사진으로 함께 남아 “왜 저장했는지”가 바로 보여요.
            </Text>
            <Button label={`사진첩에서 캡처 고르기 (최대 ${MAX_CAPTURES}장)`} onPress={() => void pick()} icon="images-outline" />
            {pickNote ? <Text style={styles.hint}>{pickNote}</Text> : null}
            {message ? <Text style={styles.error}>{message}</Text> : null}
          </View>
        ) : null}

        {step === 'reading' ? (
          <View style={styles.heroCard}>
            <PeanutCharacter state="searching" size={88} animated />
            <Text style={styles.heroTitle}>{picked.length}장을 읽고 있어요</Text>
            <Text style={styles.heroBody}>
              캡처에서 장소 단서를 찾는 중이에요. 잠깐만 기다려 주세요.
            </Text>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : null}

        {step === 'review' ? (
          <>
            {message ? <Text style={styles.notice}>{message}</Text> : null}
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
                  <PressableScale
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
            <PeanutCharacter state="planting" size={96} animated />
            <Text style={styles.heroTitle}>{message ?? describeBatchResult(result)}</Text>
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
            {result.failed_count > 0 ? (
              <Text style={styles.hint}>{result.failed[0]?.message ?? '일부 카드는 저장하지 못했어요.'}</Text>
            ) : null}
            <View style={styles.doneActions}>
              <Button label="지도에서 보기" onPress={onClose} icon="map-outline" />
              <Button label="더 담기" onPress={reset} variant="secondary" icon="add" />
            </View>
          </View>
        ) : null}
      </ScrollView>

      {step === 'review' ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          {message ? <Text style={styles.notice}>{message}</Text> : null}
          <Button
            label={count > 0 ? `${count}곳 내 지도에 담기` : '상호명을 넣어 주세요'}
            onPress={() => void save()}
            disabled={!hasSavableItems(reviews) || saving}
            loading={saving}
            fullWidth
            icon="pin"
          />
          <PressableScale accessibilityRole="button" onPress={reset} style={styles.textLink}>
            <Text style={styles.textLinkText}>다시 고르기</Text>
          </PressableScale>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.sm,
  },
  headerText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  close: {
    width: 36,
    height: 36,
    borderRadius: 18,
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
  createdList: { alignSelf: 'stretch', gap: 2 },
  createdItem: { ...typography.small, color: colors.ink },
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
