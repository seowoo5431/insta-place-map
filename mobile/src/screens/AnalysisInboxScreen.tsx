import {  useState, useMemo } from 'react';
import { ActivityIndicator, Linking, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '../components/Button';
import { PressableScale } from '../components/PressableScale';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { hasUnreadAnalysisResult, type AnalysisReview } from '../services/analysisQueue';
import type { AnalysisAlertPermission } from '../services/analysisNotificationsNative';
import { analysisReceivedTime, publicShareTitle, shareLocationReviewMessage, isInstagramBlocked, INSTAGRAM_BLOCKED_SHORT, SOURCE_PLATFORM_LABELS } from '../utils/shareInput';
import { layout, radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

interface Props {
  jobs: AnalysisReview[];
  error: string | null;
  alertPermission: AnalysisAlertPermission;
  onOpen: (id: string) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onEnableAlerts: () => Promise<unknown>;
}

export function AnalysisInboxScreen({ jobs, error, alertPermission, onOpen, onClose, onRefresh, onEnableAlerts }: Props) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const gutter = width < layout.narrowWidth ? spacing.md : spacing.screen;
  const [refreshing, setRefreshing] = useState(false);
  const [settingsError, setSettingsError] = useState(false);
  useAndroidBack(onClose);
  const refresh = async () => { if (refreshing) return; setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } };
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* 넓은 화면에서도 헤더 여백을 본문 gutter와 맞춘다(5차 점검). */}
      <View style={[styles.header, { paddingHorizontal: gutter }]}>
        <PressableScale onPress={onClose} accessibilityRole="button" accessibilityLabel="분석 결과함 닫기" style={styles.close}>
          <Ionicons name="arrow-back" size={24} color={colors.ink} />
        </PressableScale>
        <Text accessibilityRole="header" style={styles.title}>분석 결과</Text>
        <PressableScale accessibilityRole="button" accessibilityLabel="분석 결과 새로고침" accessibilityState={{ busy: refreshing }}
          onPress={() => void refresh()} disabled={refreshing} style={styles.close}>
          {refreshing ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="refresh-outline" size={20} color={colors.inkSoft} />}
        </PressableScale>
      </View>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        contentContainerStyle={[styles.body, { paddingHorizontal: gutter, paddingBottom: insets.bottom + spacing.lg }]}>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {alertPermission === 'undetermined' ? (
          <View style={styles.alertCard}>
            <Text style={styles.cardTitle}>장소를 찾으면 알려드려요</Text>
            <Button label="결과 알림 받기" onPress={() => void onEnableAlerts()} size="sm" variant="secondary" icon="notifications-outline" />
          </View>
        ) : null}
        {alertPermission === 'denied' ? (
          <View style={styles.alertCard}>
            <Text style={styles.cardTitle}>결과 알림이 꺼져 있어요</Text>
            <Text style={styles.hint}>앱 설정에서 알림을 켜거나 이 결과함에서 바로 확인할 수 있어요.</Text>
            <Button label="앱 알림 설정 열기" size="sm" variant="secondary" icon="settings-outline"
              onPress={() => {
                setSettingsError(false);
                void Linking.openSettings().catch(() => setSettingsError(true));
              }} />
            {settingsError ? <Text accessibilityRole="alert" style={styles.hint}>기기 설정에서 땅콩의 알림 권한을 확인해 주세요.</Text> : null}
          </View>
        ) : null}
        {alertPermission === 'unavailable' ? <Text style={styles.hint}>이 기기에서 알림을 준비하지 못했어요. 이 결과함에서 계속 확인할 수 있어요.</Text> : null}
        {jobs.length === 0 && !error && !refreshing ? (
          <View style={styles.empty}>
            <View style={styles.emptyMark}>
              <Ionicons name="file-tray-outline" size={24} color={colors.inkSoft} accessible={false} />
            </View>
            <Text style={styles.cardTitle}>가고 싶은 곳을 보내 주세요</Text>
            <Text style={styles.hint}>다른 앱에서 공유하기 → 땅콩을 누르거나,{ '\n' }복사한 링크를 한 번에 붙여넣어 보세요.</Text>
          </View>
        ) : jobs.map((job) => {
          const working = job.status === 'queued' || job.status === 'extracting';
          const saved = job.status === 'saved';
          const failed = job.status === 'error' || job.status === 'needs_caption';
          // 인스타가 본문을 막은 글은 '저장하지 못함'이 아니라 가게 이름만 넣으면 되는 상태다.
          const blocked = !saved && !working && isInstagramBlocked(job.result);
          const label = working ? '찾는 중' : saved ? '저장됨' : blocked ? '가게 이름으로 찾기' : failed ? '저장하지 못함' : job.status === 'canceled' ? '취소됨' : '확인하고 저장';
          const unread = hasUnreadAnalysisResult(job);
          const received = [SOURCE_PLATFORM_LABELS[job.payload.platform] ?? '공유 링크', analysisReceivedTime(job.createdAt)].filter(Boolean).join(' · ');
          const title = job.savedPlace?.name || job.result?.saved?.name || publicShareTitle(job.result?.signals?.og_title)
            || (job.status === 'ready' ? job.result?.draft.name : undefined);
          const name = title || received;
          const summary = saved ? job.savedPlace?.address || job.result?.draft.address || '지도에서 보기'
            : blocked ? INSTAGRAM_BLOCKED_SHORT
            : shareLocationReviewMessage(job.result, failed, job.status === 'error' ? job.message : null) ?? job.result?.draft.address;
          return (
            <PressableScale key={job.id} onPress={() => onOpen(job.id)} accessibilityRole="button"
              accessibilityLabel={[name, title ? received : null, label, unread ? '새 결과' : null, summary].filter(Boolean).join(', ')}
              style={styles.row}>
              <View style={[styles.resultIcon, saved ? styles.resultSaved : failed ? styles.resultFailed : null]}>
                {working ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons
                  name={saved ? 'checkmark' : failed ? 'search-outline' : job.status === 'canceled' ? 'close' : 'location-outline'}
                  size={20} color={saved ? colors.mintDeep : blocked ? colors.inkSoft : failed ? colors.danger : colors.accentDark} />}
              </View>
              <View style={styles.resultBody}>
                <View style={styles.rowTop}>
                  {unread ? <View style={styles.unreadDot} /> : null}
                  <Text style={styles.placeName} numberOfLines={1}>{name}</Text>
                </View>
                <View style={styles.rowTop}>
                  <Text style={[styles.status, saved ? styles.saved : failed && !blocked ? styles.failed : null]}>{label}</Text>
                  {title ? <Text style={styles.metadata} numberOfLines={1}>{received}</Text> : null}
                </View>
                {summary ? <Text style={styles.hint} numberOfLines={1}>{summary}</Text> : null}
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
            </PressableScale>
          );
        })}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.title, flex: 1, color: colors.ink },
  body: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center' },
  alertCard: { padding: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.accentSoft, gap: spacing.sm, marginBottom: spacing.sm },
  cardTitle: { ...typography.heading, color: colors.ink },
  hint: { ...typography.small, color: colors.inkSoft, lineHeight: 20 },
  error: { ...typography.small, color: colors.danger, padding: spacing.md, backgroundColor: colors.dangerSoft, borderRadius: radius.control, borderCurve: 'continuous' },
  emptyMark: {
    width: 56,
    height: 56,
    borderRadius: radius.card, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  empty: { alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 72, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.lineStrong, gap: spacing.md },
  resultBody: { flex: 1, minWidth: 0, gap: 2 },
  resultIcon: { width: 32, height: 32, borderRadius: radius.chip, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  resultSaved: { backgroundColor: colors.mintSoft },
  resultFailed: { backgroundColor: colors.dangerSoft },
  rowTop: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  unreadDot: { width: 8, height: 8, borderRadius: 4, borderCurve: 'continuous', backgroundColor: colors.accent },
  metadata: { ...typography.caption, color: colors.inkFaint, flexShrink: 1, marginLeft: spacing.xs },
  status: { ...typography.caption, color: colors.accentDark },
  saved: { color: colors.mintDeep },
  failed: { color: colors.danger },
  placeName: { ...typography.heading, color: colors.ink, flexShrink: 1 },
});
