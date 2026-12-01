import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { ShareIntentProvider } from 'expo-share-intent';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { api } from './src/api';
import { toUserMessage } from './src/api/client';
import type { Place } from './src/api/types';
import { AdBannerSlot } from './src/components/AdBannerSlot';
import { AdFreeSheet } from './src/components/AdFreeSheet';
import { PasteLinkSheet } from './src/components/PasteLinkSheet';
import { useMeta } from './src/hooks/useMeta';
import { useShareReceiver } from './src/hooks/useShareReceiver';
import { HomeScreen } from './src/screens/HomeScreen';
import { PlaceDetailScreen } from './src/screens/PlaceDetailScreen';
import { RankingScreen } from './src/screens/RankingScreen';
import { RecommendationScreen } from './src/screens/RecommendationScreen';
import { ReminderSettingsScreen } from './src/screens/ReminderSettingsScreen';
import { ShareConfirmScreen } from './src/screens/ShareConfirmScreen';
import { ShareMapScreen } from './src/screens/ShareMapScreen';
import { SharedMapScreen } from './src/screens/SharedMapScreen';
import { colors, spacing, typography } from './src/styles/theme';
import { ADMOB_ENABLED } from './src/config';
import { AD_FREE_PRICE_LABEL, purchaseProviderForPlatform, requestAdFreePurchase } from './src/services/monetization';
import { parseCollectionDeepLink, parsePlaceDeepLink } from './src/utils/deepLink';
import { parseSharedIntent } from './src/utils/shareInput';
import { getNearbyReminderService } from './src/services/nearbyReminderNative';

type Tab = 'home' | 'rankings' | 'recommend';

function Root() {
  const insets = useSafeAreaInsets();
  const share = useShareReceiver(api);
  const { meta } = useMeta(api);
  const [tab, setTab] = useState<Tab>('home');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Place | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [shareMapOpen, setShareMapOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [sharedSlug, setSharedSlug] = useState<string | null>(null);
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  // 광고 제거(issue #13): 로그인 계정의 `ad_free`를 읽고, 구매가 끝나면 슬롯이 즉시 사라진다.
  const [adFree, setAdFree] = useState(false);
  const [adFreeOpen, setAdFreeOpen] = useState(false);
  const reminders = useMemo(() => getNearbyReminderService(), []);

  useEffect(() => {
    let cancelled = false;
    void api
      .getMe()
      .then((me) => {
        if (!cancelled) setAdFree(Boolean(me.user.ad_free));
      })
      .catch(() => undefined); // 로그인 전(401)이면 광고 제거 전 상태로 둔다.
    return () => {
      cancelled = true;
    };
  }, []);

  const purchaseAdFree = useCallback(async (): Promise<string | null> => {
    try {
      const provider = purchaseProviderForPlatform(Platform.OS);
      const result = await requestAdFreePurchase(api, provider);
      setAdFree(Boolean(result.ad_free));
      return null;
    } catch (error) {
      return toUserMessage(error);
    }
  }, []);

  // 근처 알림(issue #12): 설정을 읽고, 알림을 누르면 그 장소 상세를 연다.
  useEffect(() => {
    let cancelled = false;
    void reminders.init().then(() => {
      if (!cancelled) setRemindersEnabled(reminders.getSettings().enabled);
    });
    const unsubscribe = reminders.onNotificationResponse((url) => {
      const parsed = parsePlaceDeepLink(url);
      if (!parsed) return;
      void api
        .getPlace(parsed.placeId)
        .then((place) => {
          setRemindersOpen(false);
          setSharedSlug(null);
          setSelected(place);
          setTab('home');
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [reminders]);

  // 저장 장소가 바뀌면 지오펜스를 다시 등록한다(꺼져 있으면 아무 것도 하지 않는다).
  useEffect(() => {
    if (!remindersEnabled) return;
    let cancelled = false;
    void api
      .listPlaces({ limit: 500 })
      .then((response) => (cancelled ? undefined : reminders.syncGeofences(response.items)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, reminders, remindersEnabled, revision]);

  // 공유 링크(pinmap://m/{slug}, https://…/m/{slug})로 들어오면 코스 미리보기를 연다.
  const incomingUrl = Linking.useURL();
  useEffect(() => {
    const parsed = parseCollectionDeepLink(incomingUrl);
    if (!parsed) return;
    setSharedSlug(parsed.slug);
    setSelected(null);
    setShareMapOpen(false);
  }, [incomingUrl]);

  const closeShare = useCallback(() => {
    share.dismiss();
  }, [share]);

  const handleSaved = useCallback(
    (place: Place) => {
      share.dismiss();
      setRevision((value) => value + 1);
      setSelected(place);
      setTab('home');
    },
    [share],
  );

  const handlePasted = useCallback(
    (input: { url: string; text: string }) => {
      setPasteOpen(false);
      // 직접 붙여넣은 값도 공유 시트와 같은 정규화·추출 경로를 탄다.
      void share.openPayload(parseSharedIntent({ text: input.text, webUrl: input.url || null }));
    },
    [share],
  );

  const handleDeleted = useCallback((id: string) => {
    setSelected((current) => (current && current.id === id ? null : current));
    setRevision((value) => value + 1);
  }, []);

  const showTabs = !selected && !share.isActive && !shareMapOpen && !sharedSlug && !remindersOpen;

  return (
    <View style={styles.root}>
      {sharedSlug ? (
        <SharedMapScreen
          api={api}
          slug={sharedSlug}
          onClose={() => setSharedSlug(null)}
          onImported={() => setRevision((value) => value + 1)}
        />
      ) : shareMapOpen ? (
        <ShareMapScreen
          api={api}
          meta={meta}
          onClose={() => setShareMapOpen(false)}
          onOpenCollection={(slug) => {
            setShareMapOpen(false);
            setSharedSlug(slug);
          }}
          onChanged={() => setRevision((value) => value + 1)}
        />
      ) : remindersOpen ? (
        <ReminderSettingsScreen
          api={api}
          reminders={reminders}
          onClose={() => {
            setRemindersOpen(false);
            setRemindersEnabled(reminders.getSettings().enabled);
            setRevision((value) => value + 1);
          }}
          onSelectPlace={(place) => {
            setRemindersOpen(false);
            setSelected(place);
          }}
        />
      ) : selected ? (
        <PlaceDetailScreen
          api={api}
          place={selected}
          onBack={() => setSelected(null)}
          onUpdated={(place) => {
            setSelected(place);
            setRevision((value) => value + 1);
          }}
          onDeleted={handleDeleted}
        />
      ) : share.isActive ? (
        <ShareConfirmScreen
          api={api}
          state={share}
          tagVocabulary={meta?.tags ?? []}
          onRetryWithCaption={(caption) => void share.retryWithCaption(caption)}
          onRetry={() => void share.retry()}
          onDismiss={closeShare}
          onSaved={handleSaved}
        />
      ) : (
        <View style={styles.tabContent}>
          {tab === 'home' ? (
            <HomeScreen
              api={api}
              meta={meta}
              revision={revision}
              onSelectPlace={setSelected}
              onOpenShare={() => setPasteOpen(true)}
              onShareMap={() => setShareMapOpen(true)}
              onOpenReminders={() => setRemindersOpen(true)}
              remindersEnabled={remindersEnabled}
            />
          ) : tab === 'rankings' ? (
            <RankingScreen
              api={api}
              meta={meta}
              revision={revision}
              onSelectPlace={setSelected}
              onSaved={() => setRevision((value) => value + 1)}
            />
          ) : (
            <RecommendationScreen
              api={api}
              meta={meta}
              revision={revision}
              onSelectPlace={setSelected}
              adFree={adFree}
              onOpenAdFree={() => setAdFreeOpen(true)}
            />
          )}
        </View>
      )}

      {showTabs ? (
        <AdBannerSlot enabled={ADMOB_ENABLED} adFree={adFree} onUpgrade={() => setAdFreeOpen(true)} />
      ) : null}

      {showTabs ? (
        <View style={[styles.tabBar, { paddingBottom: insets.bottom + spacing.sm }]}>
          {(
            [
              { key: 'home', label: '지도', icon: 'map-outline', activeIcon: 'map' },
              { key: 'rankings', label: '인기 랭킹', icon: 'trophy-outline', activeIcon: 'trophy' },
              { key: 'recommend', label: '추천', icon: 'sparkles-outline', activeIcon: 'sparkles' },
            ] as const
          ).map((item) => {
            const on = tab === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setTab(item.key)}
                style={styles.tabItem}
              >
                <Ionicons name={on ? item.activeIcon : item.icon} size={22} color={on ? colors.accent : colors.inkFaint} />
                <Text style={[styles.tabLabel, on ? styles.tabLabelOn : null]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <PasteLinkSheet visible={pasteOpen} onClose={() => setPasteOpen(false)} onSubmit={handlePasted} />
      <AdFreeSheet
        visible={adFreeOpen}
        adFree={adFree}
        priceLabel={meta?.monetization?.ad_free.price_label ?? AD_FREE_PRICE_LABEL}
        testMode={meta?.monetization?.ad_free.test_mode ?? false}
        onClose={() => setAdFreeOpen(false)}
        onPurchase={purchaseAdFree}
      />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ShareIntentProvider>
        <StatusBar style="dark" />
        <Root />
      </ShareIntentProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  tabContent: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: spacing.sm,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 3 },
  tabLabel: { ...typography.micro, color: colors.inkFaint },
  tabLabelOn: { color: colors.accent },
});
