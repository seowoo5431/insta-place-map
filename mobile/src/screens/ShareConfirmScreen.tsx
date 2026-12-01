import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Category, Place, PlaceSearchItem } from '../api/types';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { TagPicker } from '../components/TagPicker';
import { colors, radius, shadow, spacing, typography } from '../styles/theme';
import type { ShareReceiverState } from '../hooks/useShareReceiver';
import {
  buildPlacePayload,
  CATEGORIES,
  describeShareSource,
  formValuesFromDraft,
  needsCaptionForExtract,
  type DraftFormValues,
  type FieldErrors,
} from '../utils/shareInput';
import { SourceBadge, sourcePlatformIcon, sourcePlatformLabel } from '../components/SourceBadge';
import { createDraftKey, SaveGuard } from '../utils/saveGuard';

export interface ShareConfirmScreenProps {
  api: ApiClient;
  state: ShareReceiverState;
  tagVocabulary: string[];
  onRetryWithCaption: (caption: string) => void;
  onRetry: () => void;
  onDismiss: () => void;
  onSaved: (place: Place) => void;
}

const REVIEW_FIELDS = new Set(['name', 'region', 'address', 'menus', 'coords']);

export function ShareConfirmScreen({
  api,
  state,
  tagVocabulary,
  onRetryWithCaption,
  onRetry,
  onDismiss,
  onSaved,
}: ShareConfirmScreenProps) {
  const insets = useSafeAreaInsets();
  const [values, setValues] = useState<DraftFormValues>(() => formValuesFromDraft(state.extract?.draft));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedPlace, setSavedPlace] = useState<Place | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchItems, setSearchItems] = useState<PlaceSearchItem[] | null>(null);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const guard = useRef(new SaveGuard()).current;

  // 새 초안이 오면 폼을 그 초안으로 채운다. (오류일 때는 사용자가 고친 값을 그대로 둔다)
  useEffect(() => {
    if (!state.extract) return;
    setValues(formValuesFromDraft(state.extract.draft));
    setFieldErrors({});
    setSearchQuery([state.extract.draft.name, state.extract.draft.region].filter(Boolean).join(' '));
    setSearchItems(null);
    setSearchMessage(null);
  }, [state.extract]);

  useEffect(() => {
    if (state.stage === 'extracting') setNotice(null);
  }, [state.stage]);

  const review = useMemo(() => new Set(state.extract?.needs_review ?? []), [state.extract]);
  const isReview = useCallback((field: string) => REVIEW_FIELDS.has(field) && review.has(field), [review]);
  const vocab = tagVocabulary.length > 0 ? tagVocabulary : (state.extract?.draft.tags ?? []);

  const update = useCallback(<K extends keyof DraftFormValues>(key: K, value: DraftFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setNotice(null);
  }, []);

  const toggleTag = useCallback((tag: string) => {
    setValues((prev) => {
      const on = prev.tags.includes(tag);
      if (!on && prev.tags.length >= 5) return prev;
      return { ...prev, tags: on ? prev.tags.filter((item) => item !== tag) : [...prev.tags, tag] };
    });
  }, []);

  const searchPlace = useCallback(async () => {
    const query = searchQuery.trim();
    if (!query) {
      setSearchMessage('가게명이나 주소를 입력해 주세요.');
      return;
    }
    setSearching(true);
    setSearchMessage(null);
    try {
      const data = await api.searchPlaces(query, 5);
      setSearchItems(data.items);
      if (data.items.length === 0) setSearchMessage('후보를 찾지 못했어요. 동네 이름을 함께 넣어 보세요.');
      else if (data.warnings.length > 0) setSearchMessage(data.warnings[0] ?? null);
    } catch (error) {
      setSearchItems(null);
      setSearchMessage(toUserMessage(error));
    } finally {
      setSearching(false);
    }
  }, [api, searchQuery]);

  const applyCandidate = useCallback((item: PlaceSearchItem) => {
    if (item.lat === null || item.lng === null) return;
    setValues((prev) => ({
      ...prev,
      latText: String(item.lat),
      lngText: String(item.lng),
      coordAccuracy: item.precision === 'approx' ? 'approx' : 'exact',
      address: item.road_address || item.address || prev.address,
    }));
    setNotice(item.precision === 'approx' ? '동네 중심 좌표로 채웠어요.' : '후보 위치의 좌표로 채웠어요.');
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    const key = createDraftKey({
      url: state.payload?.url ?? null,
      text: state.payload?.caption ?? null,
      name: values.name,
    });
    const attempt = guard.tryStart(key);
    if (attempt === 'duplicate') {
      setNotice('이미 저장한 장소예요. 목록에서 확인해 주세요.');
      return;
    }
    if (attempt === 'in_flight') return;

    const built = buildPlacePayload(values, {
      sourceUrl: state.payload?.url ?? null,
      sourceText: state.payload?.sharedText ?? state.extract?.draft.source_text ?? null,
      sourcePlatform: state.extract?.source_platform ?? state.payload?.platform ?? null,
    });
    if (!built.ok) {
      guard.fail(key);
      setFieldErrors(built.errors);
      setNotice(built.message);
      return;
    }

    setSaving(true);
    setNotice(null);
    setFieldErrors({});
    try {
      const place = await api.createPlace(built.payload);
      guard.succeed(key);
      setSavedPlace(place);
    } catch (error) {
      guard.fail(key);
      setNotice(toUserMessage(error));
    } finally {
      setSaving(false);
    }
  }, [api, guard, saving, state.extract, state.payload, values]);

  const payloadUrl = state.payload?.url ?? null;
  const confidencePercent = Math.round((state.extract?.confidence ?? 0) * 100);
  // 서버가 판별한 출처가 우선, 없으면 공유 시트에서 읽은 링크로 판별한다.
  const platform = state.extract?.source_platform ?? state.payload?.platform ?? null;
  const platformLabel = sourcePlatformLabel(platform);
  // 로그인 벽으로 부분 성공해도 캡션을 더하면 정확해진다 → 같은 카드로 다시 추출한다.
  const captionNudge = needsCaptionForExtract(state.extract) && !state.needsCaption;
  const candidates = state.extract?.candidates ?? [];

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.headerText}>
          <Text style={styles.title}>공유한 링크로 저장</Text>
          <Text style={styles.subtitle}>
            {describeShareSource(state.payload)}에서 넘어왔어요
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onDismiss} style={styles.close}>
          <Ionicons name="close" size={20} color={colors.inkSoft} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 120 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.card, shadow.card]}>
          <View style={styles.sourceRow}>
            <Ionicons name={sourcePlatformIcon(platform)} size={16} color={colors.accent} />
            <Text style={styles.sourceText} numberOfLines={2}>
              {payloadUrl ?? state.payload?.caption.slice(0, 120) ?? '공유한 내용'}
            </Text>
            <SourceBadge platform={platform} />
          </View>
          {state.payload?.caption ? (
            <Text style={styles.captionPreview} numberOfLines={3}>
              {state.payload.caption}
            </Text>
          ) : null}
        </View>

        {state.stage === 'extracting' ? (
          <View style={[styles.card, styles.centered, shadow.card]}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText}>장소를 읽고 있어요…</Text>
          </View>
        ) : null}

        {state.stage === 'error' ? (
          <View style={[styles.card, styles.errorCard]}>
            <Text style={styles.errorTitle}>초안을 만들지 못했어요</Text>
            <Text style={styles.errorBody}>{state.message ?? '잠시 뒤 다시 시도해 주세요.'}</Text>
            <View style={styles.errorActions}>
              <Button label="다시 시도" onPress={onRetry} size="sm" variant="secondary" icon="refresh" />
            </View>
            <Text style={styles.errorHint}>캡션을 붙여넣으면 그걸로 다시 찾아볼게요. 입력한 내용은 지워지지 않아요.</Text>
          </View>
        ) : null}

        {state.needsCaption || captionNudge ? (
          <View style={[styles.card, shadow.card]}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>
                {captionNudge ? '캡션(본문)도 같이 붙여넣으면 더 정확해요' : '캡션을 붙여넣어 주세요'}
              </Text>
              <Text style={styles.sectionHint}>
                {platformLabel ? `${platformLabel} 본문을 못 읽으면 캡션을 붙여넣어 주세요` : '링크에서 본문을 못 읽으면 캡션을 붙여넣어 주세요'}
              </Text>
            </View>
            <TextInput
              value={caption}
              onChangeText={setCaption}
              placeholder={'📍성수동 어니언 성수\n팡도르 7,000원 #데이트'}
              placeholderTextColor={colors.inkFaint}
              multiline
              style={styles.captionInput}
            />
            <Button
              label={captionNudge ? '캡션 넣고 다시 추출' : '후보 위치 다시 찾기'}
              onPress={() => onRetryWithCaption(caption)}
              variant="secondary"
              size="sm"
              icon={captionNudge ? 'sparkles' : 'search'}
              disabled={caption.trim().length === 0}
            />
          </View>
        ) : null}

        {state.extract ? (
          <>
            <View style={[styles.card, shadow.card]}>
              <View style={styles.confidenceRow}>
                <Text style={styles.confidenceLabel}>정확도 {confidencePercent}%</Text>
                <View style={styles.confidenceTrack}>
                  <View style={[styles.confidenceFill, { width: `${Math.max(confidencePercent, 4)}%` }]} />
                </View>
              </View>
              {state.extract.warnings.length > 0 ? (
                <View style={styles.warnings}>
                  {state.extract.warnings.map((warning) => (
                    <Text key={warning} style={styles.warning}>
                      · {warning}
                    </Text>
                  ))}
                </View>
              ) : null}
              <Text style={styles.sectionHint}>
                노란 테두리는 서버가 확신하지 못한 항목이에요. 확인하고 저장해 주세요.
              </Text>
            </View>

            <View style={[styles.card, shadow.card]}>
              <Text style={styles.sectionTitle}>장소 정보</Text>
              <Field
                label="가게명 *"
                value={values.name}
                onChangeText={(text) => update('name', text)}
                placeholder="예) 어니언 성수"
                needsReview={isReview('name')}
                error={fieldErrors.name ?? null}
                maxLength={60}
              />
              {candidates.length > 0 ? (
                <View style={styles.candidateRow}>
                  <Text style={styles.candidateHint}>다른 후보</Text>
                  {candidates.map((candidate) => (
                    <Pressable
                      key={candidate.name}
                      accessibilityRole="button"
                      accessibilityLabel={`후보 ${candidate.name} 선택`}
                      onPress={() => {
                        update('name', candidate.name);
                        if (candidate.region) update('region', candidate.region);
                        setNotice('후보 이름으로 채웠어요.');
                      }}
                      style={styles.candidateChip}
                    >
                      <Text style={styles.candidateChipText}>{candidate.name}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View style={styles.row2}>
                <View style={styles.flex1}>
                  <Field
                    label="지역"
                    value={values.region}
                    onChangeText={(text) => update('region', text)}
                    placeholder="예) 성수동"
                    needsReview={isReview('region')}
                    error={fieldErrors.region ?? null}
                    maxLength={40}
                  />
                </View>
                <View style={styles.flex1}>
                  <Field
                    label="가까운 역"
                    value={values.station}
                    onChangeText={(text) => update('station', text)}
                    placeholder="2호선 성수역 3번 출구"
                    maxLength={60}
                  />
                </View>
              </View>

              <Text style={styles.label}>카테고리</Text>
              <View style={styles.categoryRow}>
                {CATEGORIES.map((category: Category) => {
                  const on = values.category === category;
                  return (
                    <Pressable
                      key={category}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => update('category', category)}
                      style={[styles.categoryChip, on ? styles.categoryChipOn : null]}
                    >
                      <Text style={[styles.categoryText, on ? styles.categoryTextOn : null]}>{category}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {state.extract?.draft.category_detail ? (
                <Text style={styles.sectionHint}>세부 업종: {state.extract.draft.category_detail}</Text>
              ) : null}

              <Field
                label="주소"
                value={values.address}
                onChangeText={(text) => update('address', text)}
                placeholder="도로명 주소 (선택)"
                needsReview={isReview('address')}
                error={fieldErrors.address ?? null}
                maxLength={120}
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
                placeholder={'팡도르 7,000원\n아메리카노 6,000원'}
                multiline
                needsReview={isReview('menus')}
                hint="이름과 가격을 띄어 쓰면 가격까지 저장돼요"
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
            </View>

            <View style={[styles.card, shadow.card]}>
              <Text style={styles.sectionTitle}>태그 (최대 5개)</Text>
              <TagPicker vocabulary={vocab} selected={values.tags} onToggle={toggleTag} />
            </View>

            <View style={[styles.card, shadow.card]}>
              <Text style={styles.sectionTitle}>위치</Text>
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
                    needsReview={isReview('coords')}
                  />
                </View>
              </View>
              {fieldErrors.coords ? <Text style={styles.errorInline}>{fieldErrors.coords}</Text> : null}
              <Text style={styles.sectionHint}>
                {values.coordAccuracy === 'exact'
                  ? '상호 단위 좌표를 찾았어요.'
                  : values.latText
                    ? '동네 중심 좌표예요. 후보 위치 다시 찾기로 보정할 수 있어요.'
                    : '좌표가 없어도 저장은 돼요. 목록의 “위치 미지정”에 모여요.'}
              </Text>

              <View style={styles.searchRow}>
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="가게명이나 주소로 검색"
                  placeholderTextColor={colors.inkFaint}
                  style={styles.searchInput}
                  autoCorrect={false}
                  onSubmitEditing={() => void searchPlace()}
                  returnKeyType="search"
                />
                <Button
                  label={searching ? '찾는 중' : '후보 위치 다시 찾기'}
                  onPress={() => void searchPlace()}
                  size="sm"
                  variant="secondary"
                  loading={searching}
                />
              </View>
              {searchMessage ? <Text style={styles.sectionHint}>{searchMessage}</Text> : null}
              {searchItems && searchItems.length > 0 ? (
                <View style={styles.candidates}>
                  {searchItems.map((item, index) => (
                    <Pressable
                      key={`${item.name}-${index}`}
                      accessibilityRole="button"
                      onPress={() => applyCandidate(item)}
                      style={styles.candidate}
                    >
                      <Text style={styles.candidateName}>{item.name}</Text>
                      <Text style={styles.candidateMeta} numberOfLines={1}>
                        {[item.road_address || item.address, item.precision === 'approx' ? '동네 중심' : '정확 좌표']
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          </>
        ) : null}

        {savedPlace ? (
          <View style={[styles.card, styles.savedCard]}>
            <Text style={styles.savedTitle}>저장했어요</Text>
            <Text style={styles.savedBody}>{savedPlace.name}</Text>
            <Button label="지도에서 보기" onPress={() => onSaved(savedPlace)} size="sm" icon="map-outline" />
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        <View style={styles.footerButtons}>
          <Button label="취소" onPress={onDismiss} variant="ghost" />
          <View style={styles.footerPrimary}>
            <Button
              label={savedPlace ? '저장 완료' : '내 지도에 저장'}
              onPress={() => {
                if (savedPlace) onSaved(savedPlace);
                else void save();
              }}
              fullWidth
              loading={saving}
              disabled={Boolean(savedPlace) || values.name.trim().length === 0}
              icon="pin"
            />
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: colors.bg,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  headerText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  close: { padding: 6, borderRadius: radius.pill, backgroundColor: colors.surface },
  body: { padding: spacing.lg, gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
  },
  centered: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xl },
  loadingText: { ...typography.small, color: colors.inkSoft },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sourceText: { ...typography.small, color: colors.inkSoft, flex: 1 },
  captionPreview: { ...typography.small, color: colors.inkFaint, lineHeight: 19 },
  errorCard: { backgroundColor: colors.dangerSoft, borderColor: '#F0D3D3' },
  errorTitle: { ...typography.subtitle, color: colors.danger },
  errorBody: { ...typography.small, color: colors.ink, lineHeight: 20 },
  errorActions: { flexDirection: 'row', gap: spacing.sm },
  errorHint: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  errorInline: { ...typography.micro, color: colors.danger },
  sectionHead: { gap: 2 },
  sectionTitle: { ...typography.subtitle, color: colors.ink },
  sectionHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', lineHeight: 16 },
  captionInput: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: 14,
    color: colors.ink,
    textAlignVertical: 'top',
    backgroundColor: colors.surfaceMuted,
  },
  confidenceRow: { gap: 6 },
  confidenceLabel: { ...typography.micro, color: colors.inkSoft },
  confidenceTrack: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  confidenceFill: { height: '100%', borderRadius: 3, backgroundColor: colors.accent },
  warnings: { gap: 2 },
  warning: { ...typography.micro, color: colors.warn, fontWeight: '400', lineHeight: 16 },
  row2: { flexDirection: 'row', gap: spacing.sm },
  flex1: { flex: 1 },
  candidateRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  candidateHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  candidateChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surfaceMuted,
  },
  candidateChipText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  label: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  categoryChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  categoryChipOn: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  categoryText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  categoryTextOn: { color: colors.accentDark },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  candidates: { gap: spacing.sm },
  candidate: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.surfaceMuted,
    gap: 2,
  },
  candidateName: { ...typography.subtitle, color: colors.ink, fontSize: 14 },
  candidateMeta: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  savedCard: { backgroundColor: colors.mintSoft, borderColor: '#CFEADF', alignItems: 'flex-start' },
  savedTitle: { ...typography.subtitle, color: colors.mint },
  savedBody: { ...typography.body, color: colors.ink },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  notice: { ...typography.micro, color: colors.warn },
  footerButtons: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  footerPrimary: { flex: 1 },
});
