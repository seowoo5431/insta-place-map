import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, Alert, FlatList, Image, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { ApiError, toUserMessage } from '../api/client';
import type { SharedCollection, SharedCollectionPlace, PlacePinComment } from '../api/types';
import { categoryIcon } from '../components/PlaceCard';
import { ErrorNotice } from '../components/ErrorNotice';
import { ListLoading } from '../components/LoadingBlock';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import {
  blockAuthor,
  clearBlockedAuthors,
  loadBlockedAuthors,
  visibleComments,
} from '../services/blockedAuthors';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { confirmAction } from '../utils/confirmAction';
import { requestInAppChoice } from '../services/appFeedback';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { PHOTO_CARD_WIDTH, photoUri, primaryPhoto } from '../utils/photos';

export interface SharedMapScreenProps {
  api: ApiClient;
  slug: string;
  /** 비로그인 열람자를 구분하는 기기 키(좋아요 중복 방지). */
  viewerKey?: string | null;
  onClose: () => void;
  /** 통째로 담은 뒤 내 지도(홈) 목록·숫자를 새로 고친다. */
  onImported?: () => void;
}

/**
 * 공유된 지도·코스 열람 + 통째로 담기 (issue #11).
 *
 * 카카오톡에서 받은 링크(`https://…/m/{slug}`)를 앱으로 열면(`pinmap://m/{slug}`)
 * 이 화면이 뜬다. 장소를 훑어보고 한 번에 내 지도로 가져온다(중복은 건너뛴다).
 * 핀마다 하트(좋아요)와 한줄 코멘트를 남길 수 있다(핀맵 보완).
 */
export function SharedMapScreen({ api, slug, viewerKey = null, onClose, onImported }: SharedMapScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [collection, setCollection] = useState<SharedCollection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [imported, setImported] = useState<{ created: number; skipped: number } | null>(null);
  // 핀별로 busy 를 둔다. 예전에는 단일 문자열이라 한 핀이 저장 중이면 다른 핀의
  // 좋아요·코멘트가 아무 반응 없이 무시됐다.
  const [busyPins, setBusyPins] = useState<Record<string, boolean>>({});
  // 신고·차단: 신고는 서버로, 차단(이 작성자 코멘트 숨기기)은 이 기기에만 저장한다.
  const [blocked, setBlocked] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  // 당겨서 새로고침 + 열려 있는 동안 30초 자동 갱신(#12): 친구가 담은 곳이 바로 보인다.
  const [refreshing, setRefreshing] = useState(false);
  // 이 지도를 만든 사람 따라가기(#25).
  const [followBusy, setFollowBusy] = useState(false);
  const setPinBusy = useCallback((placeId: string, busy: boolean) => {
    setBusyPins((current) => {
      if (busy) return { ...current, [placeId]: true };
      const next = { ...current };
      delete next[placeId];
      return next;
    });
  }, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    setMissing(false);
    try {
      const data = await api.getCollection(slug, { viewerKey });
      setCollection(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setMissing(true);
      else if (!silent) setError(toUserMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [api, slug, viewerKey]);

  useEffect(() => {
    void load();
  }, [load]);

  // 열려 있는 동안 30초마다 조용히 새로 받는다(탭을 보고 있을 때만 의미가 있지만,
  // 이 화면은 닫히면 언마운트되므로 화면 수명 = 열람 시간이다).
  useEffect(() => {
    const timer = setInterval(() => void load(true), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void loadBlockedAuthors().then((keys) => {
      if (!cancelled) setBlocked(keys);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const blockedSet = useMemo(() => new Set(blocked), [blocked]);

  const updateItem = useCallback((placeId: string, patch: Partial<SharedCollectionPlace>) => {
    setCollection((current) =>
      current
        ? { ...current, items: current.items.map((item) => (item.id === placeId ? { ...item, ...patch } : item)) }
        : current,
    );
  }, []);

  /** 핀 하트: 서버가 돌려준 수와 내 상태로 바로 맞춘다. */
  const like = useCallback(
    async (item: SharedCollectionPlace) => {
      if (busyPins[item.id]) return;
      setPinBusy(item.id, true);
      try {
        const result = await api.likeSharedPlace(slug, item.id, { viewerKey });
        updateItem(item.id, { like_count: result.like_count, liked_by_me: result.liked_by_me });
      } catch (err) {
        setError(toUserMessage(err));
      } finally {
        setPinBusy(item.id, false);
      }
    },
    [api, busyPins, setPinBusy, slug, updateItem, viewerKey],
  );

  /** 핀 한줄 코멘트: 성공하면 최신 목록으로 바꾼다. */
  const comment = useCallback(
    async (item: SharedCollectionPlace, body: string): Promise<boolean> => {
      if (busyPins[item.id]) return false;
      setPinBusy(item.id, true);
      try {
        const result = await api.commentSharedPlace(slug, item.id, { body, viewerKey });
        updateItem(item.id, { comments: result.comments });
        return true;
      } catch (err) {
        setError(toUserMessage(err));
        return false;
      } finally {
        setPinBusy(item.id, false);
      }
    },
    [api, busyPins, setPinBusy, slug, updateItem, viewerKey],
  );

  /** 내가 쓴 코멘트 삭제. 서버는 쓴 사람·공유 지도 주인만 허용한다. */
  const deleteComment = useCallback(
    async (item: SharedCollectionPlace, target: PlacePinComment) => {
      if (busyPins[item.id]) return;
      setPinBusy(item.id, true);
      try {
        await api.deleteSharedComment(slug, target.id);
        updateItem(item.id, { comments: item.comments.filter((entry) => entry.id !== target.id) });
      } catch (err) {
        setError(toUserMessage(err));
      } finally {
        setPinBusy(item.id, false);
      }
    },
    [api, busyPins, setPinBusy, slug, updateItem],
  );

  /** 신고: 서버가 3회째에 코멘트를 가린다. 가려지면 이 화면에서도 바로 뺀다. */
  const reportComment = useCallback(
    async (item: SharedCollectionPlace, target: PlacePinComment) => {
      setNotice(null);
      try {
        const result = await api.reportSharedComment(slug, target.id, { viewerKey });
        hapticLight('select');
        if (result.hidden) {
          updateItem(item.id, { comments: item.comments.filter((entry) => entry.id !== target.id) });
        }
        setNotice(
          result.hidden
            ? '신고가 쌓여 이 코멘트를 가렸어요.'
            : result.duplicate
              ? '이미 신고한 코멘트예요.'
              : '신고했어요. 신고가 쌓이면 자동으로 가려져요.',
        );
      } catch (err) {
        setNotice(toUserMessage(err));
      }
    },
    [api, slug, updateItem, viewerKey],
  );

  /** 차단: 이 작성자의 코멘트를 이 기기에서만 숨긴다(서버에 알리지 않는다). */
  const hideAuthor = useCallback(async (target: PlacePinComment) => {
    const next = await blockAuthor(target.author_key);
    setBlocked(next);
    hapticLight('select');
    setNotice(`${target.author_name} 님의 코멘트를 숨겼어요. 이 기기에만 적용돼요.`);
  }, []);

  const openCommentMenu = useCallback(
    (item: SharedCollectionPlace, target: PlacePinComment) => {
      const message = `"${target.body.slice(0, 60)}"`;
      // 앱 안 선택 카드(#36). 호스트가 없으면(웹 미리보기·테스트) 시스템 알림창으로 대신한다.
      const inApp = requestInAppChoice({
        title: '코멘트',
        message,
        options: [
          { label: '신고하기', destructive: true },
          { label: '이 작성자 코멘트 숨기기' },
        ],
      });
      if (inApp) {
        void inApp.then((index) => {
          if (index === 0) void reportComment(item, target);
          else if (index === 1) void hideAuthor(target);
        });
        return;
      }
      Alert.alert('코멘트', message, [
        { text: '신고하기', style: 'destructive', onPress: () => void reportComment(item, target) },
        { text: '이 작성자 코멘트 숨기기', onPress: () => void hideAuthor(target) },
        { text: '취소', style: 'cancel' },
      ]);
    },
    [hideAuthor, reportComment],
  );

  const showBlockedAgain = useCallback(async () => {
    await clearBlockedAuthors();
    setBlocked([]);
    setNotice('숨긴 작성자를 모두 다시 보여 드려요.');
  }, []);

  const confirmDeleteComment = useCallback(
    (item: SharedCollectionPlace, target: PlacePinComment) => {
      confirmAction({
        title: '코멘트를 지울까요?',
        message: `"${target.body.slice(0, 60)}"`,
        confirmLabel: '지우기',
        onConfirm: () => void deleteComment(item, target),
      });
    },
    [deleteComment],
  );

  useAndroidBack(onClose);

  const clone = useCallback(async () => {
    if (cloning || !collection) return;
    setCloning(true);
    try {
      const result = await api.cloneCollection(collection.slug);
      setImported({ created: result.created_count, skipped: result.skipped_count });
      hapticLight('success');
      onImported?.();
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) {
        setError('로그인이 필요해요. 로그인한 뒤 다시 담아 주세요.');
      } else {
        setError(toUserMessage(err));
      }
    } finally {
      setCloning(false);
    }
  }, [api, cloning, collection, onImported]);

  const alreadyAll = collection ? collection.items.every((item) => item.already_saved) : false;

  /** 공유 링크만 보고 만든 사람의 공개 지도만 새 소식으로 받는다(#25). */
  const toggleFollow = useCallback(async () => {
    if (!collection || followBusy) return;
    setFollowBusy(true);
    try {
      if (collection.following) {
        await api.unfollowCollection(slug);
        setCollection({ ...collection, following: false });
        setNotice('따라가기를 그만뒀어요.');
      } else {
        const result = await api.followCollection(slug);
        setCollection({ ...collection, following: true });
        setNotice(result.message ?? `${result.name ?? '이 사람'}의 새 지도를 둘러보기에서 볼 수 있어요.`);
      }
      hapticLight('select');
    } catch (err) {
      setNotice(toUserMessage(err));
    } finally {
      setFollowBusy(false);
    }
  }, [api, collection, followBusy, slug]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </PressableScale>
        <Text style={styles.headerTitle} kind="display">공유된 땅콩 지도</Text>
      </View>

      {loading ? (
        <View style={styles.loadingList}>
          <ListLoading rows={4} />
        </View>
      ) : missing ? (
        <View style={styles.center}>
          <View style={styles.emptyMark}>
            <Ionicons name="search-outline" size={22} color={colors.inkSoft} />
          </View>
          <Text style={styles.emptyTitle}>공유 링크를 찾을 수 없어요</Text>
          <Text style={styles.emptyBody}>주소가 잘못됐거나, 공유한 사람이 링크를 폐기했어요.</Text>
          <PressableScale accessibilityRole="button" onPress={onClose} style={styles.emptyButton}>
            <Text style={styles.emptyButtonText}>돌아가기</Text>
          </PressableScale>
        </View>
      ) : error && !collection ? (
        <View style={styles.center}>
          <ErrorNotice message={error} onRetry={() => void load()} centered />
        </View>
      ) : collection ? (
        <>
          <FlatList
            data={collection.items}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 150 }]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={async () => {
                  setRefreshing(true);
                  try {
                    await load(true);
                  } finally {
                    setRefreshing(false);
                  }
                }}
              />
            }
            ItemSeparatorComponent={() => <View style={styles.separator} />}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <View style={styles.hero}>
                <View style={styles.heroTop}>
                  <View style={styles.heroText}>
                    <Text style={styles.eyebrow}>친구가 보낸 땅콩 지도</Text>
                    <Text style={styles.title}>{collection.title}</Text>
                    <Text style={styles.meta}>
                      {[collection.region, `${collection.place_count}곳`].filter(Boolean).join(' · ')}
                      {collection.clone_count > 0 ? ` · ${collection.clone_count}번 담겼어요` : ''}
                    </Text>
                  </View>
                </View>
                {collection.mine ? null : (
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={collection.following ? '이 사람 지도 따라가기 그만두기' : '이 사람 지도 따라가기'}
                    accessibilityState={{ selected: Boolean(collection.following), busy: followBusy }}
                    onPress={() => void toggleFollow()}
                    style={[styles.followButton, collection.following ? styles.followButtonOn : null]}
                  >
                    <Ionicons
                      name={collection.following ? 'checkmark-circle' : 'person-add-outline'}
                      size={14}
                      color={collection.following ? colors.mintDeep : colors.inkSoft}
                    />
                    <Text style={[styles.followText, collection.following ? styles.followTextOn : null]}>
                      {collection.following ? '따라가는 중' : '이 사람 지도 따라가기'}
                    </Text>
                  </PressableScale>
                )}
                {collection.description ? <Text style={styles.description}>{collection.description}</Text> : null}
                {imported ? (
                  <View style={styles.importedBox}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.mint} />
                    <Text style={styles.importedText}>
                      {imported.created > 0
                        ? `${imported.created}곳을 내 지도에 담았어요`
                        : '이미 내 지도에 모두 있어요'}
                      {imported.skipped > 0 ? ` (${imported.skipped}곳은 이미 있어요)` : ''}
                    </Text>
                  </View>
                ) : null}
                {error ? <Text style={styles.errorText}>{error}</Text> : null}
                {notice ? <Text style={styles.noticeText} accessibilityLiveRegion="polite">{notice}</Text> : null}
                {blocked.length > 0 ? (
                  <PressableScale accessibilityRole="button" onPress={() => void showBlockedAgain()} style={styles.blockedRow}>
                    <Ionicons name="eye-off-outline" size={14} color={colors.inkFaint} />
                    <Text style={styles.blockedText}>숨긴 작성자 {blocked.length}명 · 다시 보기</Text>
                  </PressableScale>
                ) : null}
              </View>
            }
            renderItem={({ item }) => (
              <SharedPlaceRow
                item={item}
                api={api}
                busy={Boolean(busyPins[item.id])}
                blocked={blockedSet}
                onLike={() => void like(item)}
                onComment={(body) => comment(item, body)}
                onDeleteComment={(target) => confirmDeleteComment(item, target)}
                onCommentMenu={(target) => openCommentMenu(item, target)}
              />
            )}
            ListEmptyComponent={<Text style={styles.emptyBody}>공유된 장소가 아직 없어요.</Text>}
          />

          <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="통째로 내 지도에 담기"
              accessibilityState={{ disabled: cloning || Boolean(imported) || alreadyAll }}
              disabled={cloning || Boolean(imported) || alreadyAll || collection.items.length === 0}
              onPress={() => void clone()}
              style={[styles.cta, cloning || Boolean(imported) || alreadyAll ? styles.ctaDone : null]}
            >
              <Text style={[styles.ctaText, cloning || Boolean(imported) || alreadyAll ? styles.ctaTextDone : null]}>
                {cloning
                  ? '땅콩에 담는 중…'
                  : imported || alreadyAll
                    ? '담았어요'
                    : `땅콩에 통째로 내 지도에 담기 (${collection.place_count}곳)`}
              </Text>
            </PressableScale>
            <Text style={styles.footerHint}>이미 내 지도에 있는 곳은 건너뛰고, 앱을 설치하지 않아도 바로 담겨요.</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

interface SharedPlaceRowProps {
  item: SharedCollectionPlace;
  api: ApiClient;
  busy: boolean;
  blocked: ReadonlySet<string>;
  onLike: () => void;
  onComment: (body: string) => Promise<boolean>;
  onDeleteComment: (target: PlacePinComment) => void;
  onCommentMenu: (target: PlacePinComment) => void;
}

function SharedPlaceRow({ item, api, busy, blocked, onLike, onComment, onDeleteComment, onCommentMenu }: SharedPlaceRowProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const comments = visibleComments(item.comments, blocked);
  const photo = primaryPhoto(item.photos);
  const menus = item.menus
    .slice(0, 2)
    .map((menu) => (menu.price == null ? menu.name : `${menu.name} ${menu.price.toLocaleString('ko-KR')}원`))
    .join(' · ');

  const submit = async () => {
    const text = draft.trim();
    if (!text) {
      setError('한 줄만 적어 주세요.');
      return;
    }
    setError(null);
    const ok = await onComment(text);
    if (ok) {
      setDraft('');
      setComposing(false);
    }
  };

  return (
    <View style={styles.row}>
      <View style={styles.rowMedia}>
        {photo ? (
          <Image
            source={{ uri: photoUri(api.baseUrl, photo, { width: PHOTO_CARD_WIDTH }) }}
            style={styles.rowPhoto}
            accessibilityLabel={photo.caption || `${item.name} 사진`}
          />
        ) : (
          <View style={styles.rowEmoji}>
            <Ionicons name={categoryIcon(item.category)} size={15} color={colors.inkSoft} />
          </View>
        )}
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.rowName} numberOfLines={1}>
            {item.name}
          </Text>
          {item.visited ? (
            <Text style={[styles.visitBadge, item.visit_verdict === 'love' ? styles.visitBadgeLove : null]}>
              {item.visit_verdict === 'love' ? '또 갈래요' : '다녀옴'}
            </Text>
          ) : null}
          {item.already_saved ? <Text style={styles.savedBadge}>담김</Text> : null}
        </View>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {[item.region ?? '지역 미지정', item.category].join(' · ')}
        </Text>
        {menus ? (
          <Text style={styles.rowMenus} numberOfLines={1}>
            {menus}
          </Text>
        ) : null}
        {item.note ? (
          <Text style={styles.rowNote} numberOfLines={2}>
            {item.note}
          </Text>
        ) : null}

        {/* 핀별 하트 + 코멘트 */}
        <View style={styles.reactionRow}>
          <PressableScale hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`${item.name} 좋아요 ${item.like_count}개`}
            accessibilityState={{ selected: item.liked_by_me, disabled: busy }}
            onPress={onLike}
            style={styles.reactionButton}
          >
            <Ionicons
              name={item.liked_by_me ? 'heart' : 'heart-outline'}
              size={16}
              color={item.liked_by_me ? colors.coralDark : colors.inkFaint}
            />
            <Text style={[styles.reactionText, item.liked_by_me ? styles.reactionTextOn : null]}>
              {item.like_count > 0 ? item.like_count : '좋아요'}
            </Text>
          </PressableScale>
          <PressableScale hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={composing ? '코멘트 닫기' : '한줄 코멘트 쓰기'}
            onPress={() => setComposing((open) => !open)}
            style={styles.reactionButton}
          >
            <Ionicons name="chatbubble-outline" size={15} color={colors.inkFaint} />
            <Text style={styles.reactionText}>
              {comments.length > 0 ? `${comments.length}개 코멘트` : '코멘트'}
            </Text>
          </PressableScale>
        </View>

        {comments.length > 0 ? (
          <View style={styles.comments}>
            {comments.map((comment) => (
              <View key={comment.id} style={styles.commentRow}>
                <Text style={styles.commentLine} numberOfLines={2}>
                  <Text style={styles.commentAuthor}>{comment.author_name}</Text>
                  {`  ${comment.body}`}
                </Text>
                {comment.mine ? (
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={`내 코멘트 ${comment.body.slice(0, 20)} 지우기`}
                    onPress={() => onDeleteComment(comment)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    style={styles.commentDelete}
                  >
                    <Ionicons name="close" size={12} color={colors.inkFaint} />
                  </PressableScale>
                ) : (
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={`${comment.author_name} 코멘트 신고 또는 숨기기`}
                    accessibilityHint="신고하거나 이 작성자의 코멘트를 숨길 수 있어요"
                    onPress={() => onCommentMenu(comment)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    style={styles.commentDelete}
                  >
                    <Ionicons name="ellipsis-horizontal" size={12} color={colors.inkFaint} />
                  </PressableScale>
                )}
              </View>
            ))}
          </View>
        ) : null}

        {composing ? (
          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="한 줄 코멘트 (예: 웨이팅 20분)"
              placeholderTextColor={colors.inkFaint}
              style={styles.composerInput}
              maxLength={120}
              returnKeyType="send"
              onSubmitEditing={() => void submit()}
              accessibilityLabel={`${item.name} 한줄 코멘트`}
            />
            <PressableScale hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="코멘트 남기기"
              onPress={() => void submit()}
              disabled={busy}
              style={styles.sendButton}
            >
              {busy ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Ionicons name="arrow-up" size={16} color={colors.onPrimary} />}
            </PressableScale>
          </View>
        ) : null}
        {error ? <Text style={styles.commentError}>{error}</Text> : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { ...typography.title, color: colors.ink },
  followButton: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 8,
    backgroundColor: colors.surface, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7,
  },
  followButtonOn: { backgroundColor: colors.mintSoft },
  followText: { ...typography.micro, color: colors.inkSoft, fontWeight: '700' },
  followTextOn: { color: colors.mintDeep },
  visitBadge: {
    ...typography.micro, color: colors.mintDeep, backgroundColor: colors.mintSoft,
    borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, fontWeight: '700', overflow: 'hidden',
  },
  visitBadgeLove: { color: colors.coralDark, backgroundColor: colors.coralSoft },
  loadingList: { flex: 1, paddingHorizontal: spacing.screen, paddingTop: spacing.lg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  emptyMark: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { ...typography.subtitle, color: colors.ink, textAlign: 'center', fontWeight: '600' },
  emptyBody: { ...typography.small, color: colors.inkSoft, textAlign: 'center', lineHeight: 20 },
  emptyButton: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  emptyButtonText: { ...typography.small, color: colors.onPrimary, fontWeight: '700' },
  list: { padding: spacing.lg, paddingTop: spacing.sm },
  hero: { gap: 4, paddingBottom: spacing.md },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heroText: { flex: 1, gap: 4 },
  eyebrow: { ...typography.micro, color: colors.accent },
  title: { ...typography.display, color: colors.ink },
  meta: { ...typography.small, color: colors.inkSoft },
  description: { ...typography.small, color: colors.inkSoft, lineHeight: 20, marginTop: 4 },
  importedBox: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.mintSoft,
  },
  importedText: { ...typography.micro, color: colors.mint, flex: 1 },
  errorText: { ...typography.micro, color: colors.danger, fontWeight: '400', marginTop: spacing.sm },
  noticeText: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', marginTop: 6, lineHeight: 16 },
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6, minHeight: 30 },
  blockedText: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
  separator: { height: 1, backgroundColor: colors.line },
  row: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.md },
  rowMedia: { width: 52 },
  rowPhoto: { width: 52, height: 52, borderRadius: 14, backgroundColor: colors.surfaceMuted },
  rowEmoji: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowName: { ...typography.subtitle, color: colors.ink, flex: 1 },
  savedBadge: {
    ...typography.micro,
    color: colors.mint,
    backgroundColor: colors.mintSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  rowMeta: { ...typography.small, color: colors.inkSoft },
  rowMenus: { ...typography.small, color: colors.inkSoft },
  rowNote: { ...typography.small, color: colors.inkFaint },
  reactionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 4 },
  reactionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    minHeight: 30,
  },
  reactionText: { ...typography.micro, color: colors.inkFaint, fontWeight: '600' },
  reactionTextOn: { color: colors.coralDark },
  comments: { marginTop: 4, gap: 2 },
  commentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  commentLine: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 16, flex: 1 },
  commentDelete: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  commentAuthor: { color: colors.ink, fontWeight: '700' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  composerInput: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    fontSize: 13,
    color: colors.ink,
  },
  sendButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentError: { ...typography.micro, color: colors.danger, fontWeight: '400' },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: 6,
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  cta: {
    paddingVertical: 16,
    borderRadius: radius.lg,
    backgroundColor: colors.coralDark,
    alignItems: 'center',
    shadowColor: '#EF5F4B',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 16,
    elevation: 5,
  },
  ctaDone: { backgroundColor: colors.surfaceMuted },
  ctaText: { ...typography.subtitle, color: colors.onPrimary, fontWeight: '800' },
  ctaTextDone: { color: colors.inkSoft },
  footerHint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center' },
});
