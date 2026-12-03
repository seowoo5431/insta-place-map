import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '../components/Button';
import { PressableScale } from '../components/PressableScale';
import { PeanutCharacter } from '../components/PeanutCharacter';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useMotionSettings } from '../hooks/useMotionSettings';
import type { AnalysisReview } from '../services/analysisQueue';
import type { AnalysisAlertPermission } from '../services/analysisNotificationsNative';
import { SOURCE_PLATFORM_LABELS } from '../utils/shareInput';
import { colors, radius, spacing, typography } from '../theme';

interface Props {
  jobs: AnalysisReview[];
  error: string | null;
  alertPermission: AnalysisAlertPermission;
  nativeBackgroundAvailable?: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onEnableAlerts: () => Promise<unknown>;
}

export function AnalysisInboxScreen({ jobs, error, alertPermission, onOpen, onClose, onRefresh, onEnableAlerts, nativeBackgroundAvailable = false }: Props) {
  const insets = useSafeAreaInsets();
  const motion = useMotionSettings();
  const [refreshing, setRefreshing] = useState(false);
  useAndroidBack(onClose);
  const refresh = async () => { if (refreshing) return; setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } };
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale onPress={onClose} accessibilityRole="button" accessibilityLabel="분석 결과함 닫기" style={styles.close}>
          <Ionicons name="arrow-back" size={22} color={colors.ink} />
        </PressableScale>
        <Text style={styles.title}>장소 찾기 결과</Text>
        <Button label="새로 확인" onPress={() => void refresh()} loading={refreshing} size="sm" variant="ghost" />
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xl }]}>
        <Text style={styles.subtitle}>공유한 내용은 여기에 남아 있어요.</Text>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {alertPermission === 'undetermined' ? (
          <View style={styles.alertCard}>
            <Text style={styles.cardTitle}>다른 앱에 다녀와도 괜찮아요</Text>
            <Text style={styles.hint}>분석은 서버에서 이어가요. 알림을 허용하지 않아도 여기에서 결과를 확인할 수 있어요.</Text>
            <Button label="결과 알림 받기" onPress={() => void onEnableAlerts()} size="sm" variant="secondary" icon="notifications-outline" />
          </View>
        ) : null}
        {alertPermission === 'denied' ? <Text style={styles.hint}>결과 알림이 꺼져 있어요. 이 결과함은 계속 사용할 수 있어요.</Text> : null}
        {alertPermission === 'unavailable' ? <Text style={styles.hint}>이 기기에서 알림을 준비하지 못했어요. 이 결과함에서 계속 확인할 수 있어요.</Text> : null}
        {jobs.length === 0 ? (
          <View style={styles.empty}>
            <PeanutCharacter state="idle" size={64} animated={motion.animated} decorative />
            <Text style={styles.cardTitle}>가고 싶은 곳을 보내 주세요</Text>
            <Text style={styles.hint}>다른 앱에서 공유하기 → 땅콩을 누르거나,{ '\n' }복사한 링크를 한 번에 붙여넣어 보세요.</Text>
          </View>
        ) : jobs.map((job) => {
          const working = job.status === 'queued' || job.status === 'extracting';
          const saved = job.status === 'saved';
          const failed = job.status === 'error' || job.status === 'canceled';
          const label = working ? '찾는 중' : saved ? '저장됨' : job.status === 'needs_caption' ? '내용 추가 필요' : failed ? '다시 확인' : '확인하고 저장';
          return (
            <PressableScale key={job.id} onPress={() => onOpen(job.id)} accessibilityRole="button"
              accessibilityLabel={`${job.result?.draft.name || SOURCE_PLATFORM_LABELS[job.payload.platform]} ${label}`}
              containerStyle={styles.rowContainer} style={styles.row}>
              <View style={styles.rowTop}>
                <Text style={styles.platform}>{SOURCE_PLATFORM_LABELS[job.payload.platform]}</Text>
                <Text style={[styles.badge, saved ? styles.saved : failed ? styles.failed : null]}>{label}</Text>
              </View>
              <Text style={styles.placeName} numberOfLines={1}>{job.result?.draft.name || (working ? '장소를 찾고 있어요' : '공유한 장소')}</Text>
              <Text style={styles.hint} numberOfLines={2}>{job.result?.draft.address || job.message || job.payload.caption || job.payload.url || '링크나 캡션을 다시 확인해 주세요.'}</Text>
              <View style={styles.rowBottom}>
                <Text style={styles.meta}>{saved ? '내 지도에서 다시 열 수 있어요' : working ? '완료되면 이곳에서 이어서 확인해요' : job.status === 'needs_caption' ? '캡션을 더하거나 직접 검색해요' : '이름과 위치를 확인해 주세요'}</Text>
                {working ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="chevron-forward" size={18} color={colors.inkSoft} />}
              </View>
            </PressableScale>
          );
        })}
        <Text style={styles.footnote}>분석만 자동으로 진행해요. 저장은 확인한 뒤에 해요.{ '\n' }{nativeBackgroundAvailable ? 'Android 처리 서비스가 실행되는 동안 다른 앱에서도 결과를 알려드려요. 강제 중지나 OS 종료 뒤에는 다시 열어 확인해 주세요.' : '현재 개발 버전은 앱이 완전히 종료된 동안의 실시간 푸시는 지원하지 않아요. 다시 열면 결과를 확인할 수 있어요.'}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, minHeight: 62 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.subtitle, flex: 1, color: colors.ink },
  body: { paddingHorizontal: spacing.screen, gap: spacing.md },
  subtitle: { ...typography.small, color: colors.inkSoft, marginBottom: spacing.sm },
  alertCard: { padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.accentSoft, gap: spacing.sm },
  cardTitle: { ...typography.subtitle, color: colors.ink },
  hint: { ...typography.small, color: colors.inkSoft, lineHeight: 20 },
  error: { ...typography.small, color: colors.danger, padding: spacing.md, backgroundColor: colors.dangerSoft, borderRadius: radius.md },
  empty: { alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.md },
  rowContainer: { alignSelf: 'stretch' },
  row: { padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.card, gap: spacing.sm },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  platform: { ...typography.micro, color: colors.inkSoft },
  badge: { ...typography.micro, color: colors.accentDark, backgroundColor: colors.accentSoft, paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.pill },
  saved: { color: colors.mintDeep, backgroundColor: colors.mintSoft },
  failed: { color: colors.danger, backgroundColor: colors.dangerSoft },
  placeName: { ...typography.subtitle, color: colors.ink },
  rowBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  meta: { ...typography.micro, color: colors.inkFaint, flex: 1 },
  footnote: { ...typography.micro, color: colors.inkFaint, lineHeight: 18, marginTop: spacing.md },
});
