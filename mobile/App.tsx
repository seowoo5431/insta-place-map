import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { ShareIntentProvider } from 'expo-share-intent';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { api } from './src/api';
import type { Place } from './src/api/types';
import { PasteLinkSheet } from './src/components/PasteLinkSheet';
import { useMeta } from './src/hooks/useMeta';
import { useShareReceiver } from './src/hooks/useShareReceiver';
import { HomeScreen } from './src/screens/HomeScreen';
import { PlaceDetailScreen } from './src/screens/PlaceDetailScreen';
import { RankingScreen } from './src/screens/RankingScreen';
import { RecommendationScreen } from './src/screens/RecommendationScreen';
import { ShareConfirmScreen } from './src/screens/ShareConfirmScreen';
import { ShareMapScreen } from './src/screens/ShareMapScreen';
import { SharedMapScreen } from './src/screens/SharedMapScreen';
import { colors, spacing, typography } from './src/styles/theme';
import { parseCollectionDeepLink } from './src/utils/deepLink';
import { parseSharedIntent } from './src/utils/shareInput';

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
  const [sharedSlug, setSharedSlug] = useState<string | null>(null);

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

  const showTabs = !selected && !share.isActive && !shareMapOpen && !sharedSlug;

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
            <RecommendationScreen api={api} meta={meta} revision={revision} onSelectPlace={setSelected} />
          )}
        </View>
      )}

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
