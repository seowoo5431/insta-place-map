import {  useCallback, useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Place } from '../api/types';
import { LegalLinks } from '../components/LegalLinks';
import { NearbyDiscoveryCard } from '../components/NearbyDiscoveryCard';
import {
  RADIUS_OPTIONS,
  formatDistance,
  minutesToLabel,
  toReminderPlace,
  type NearbyCandidate,
  type NearbyReminderService,
  type NearbyReminderSettings,
  type PermissionState,
  type ReminderDecision,
} from '../services/nearbyReminder';
import { PressableScale } from '../components/PressableScale';
import { hapticLight } from '../services/haptics';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { useAndroidBack } from '../hooks/useAndroidBack';

export interface ReminderSettingsScreenProps {
  api: ApiClient;
  reminders: NearbyReminderService;
  /** 처음 보여 줄 면: 'events'면 주변 행사부터(#15). */
  initialKind?: 'food' | 'events';
  onClose: () => void;
  onSelectPlace: (place: Place) => void;
  onSaved: () => void;
}

const DECISION_LABELS: Partial<Record<ReminderDecision, string>> = {
  ok: '알림 대상',
  disabled: '알림 꺼짐',
  visited: '다녀온 곳',
  quiet_hours: '조용한 시간',
  daily_limit: '오늘 한도 초과',
  cooldown: '오늘 이미 알림',
  outside_radius: '반경 밖',
  no_coords: '좌표 없음',
};

const PERMISSION_HINTS: Record<PermissionState, string | null> = {
  granted: null,
  foreground_only: '근처 알림은 꺼져 있어요. 설정에서 위치를 "항상"으로 바꾸면 켤 수 있어요. 지금 내 주변 확인은 계속 사용할 수 있어요.',
  notifications_denied: '알림 권한이 없어 근처 알림을 켤 수 없어요. 기기 설정에서 땅콩 알림을 허용해 주세요.',
  denied: '위치 권한이 없어 근처 알림을 켤 수 없어요. 기기 설정에서 땅콩 위치를 허용해 주세요.',
  unavailable: '이 기기에서는 위치 알림을 쓸 수 없어요. 지도·리스트·저장은 그대로 동작해요.',
};

/**
 * 근처 알림 설정 (issue #12).
 *
 * 서버에는 아무 것도 저장하지 않는다. 설정·알림 이력은 기기(`AsyncStorage`)에만 남는다.
 * 위치 권한을 거부해도 이 화면 밖의 기능은 그대로 동작한다.
 */
export function ReminderSettingsScreen({ api, reminders, initialKind = 'food', onClose, onSelectPlace, onSaved }: ReminderSettingsScreenProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // 안드로이드 기기 뒤로가기는 헤더 '뒤로'와 같다(앱을 종료시키지 않는다).
  useAndroidBack(onClose);
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState<NearbyReminderSettings>(reminders.getSettings());
  const [places, setPlaces] = useState<Place[]>([]);
  const [permission, setPermission] = useState<PermissionState>(reminders.getPermission());
  const [nearby, setNearby] = useState<NearbyCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPlaces = useCallback(async () => {
    try {
      const response = await api.listPlaces({ limit: 500 });
      setPlaces(response.items);
      return response.items;
    } catch (err) {
      setError(toUserMessage(err));
      return [];
    }
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await reminders.init();
      if (cancelled) return;
      setSettings(reminders.getSettings());
      const items = await loadPlaces();
      if (cancelled) return;
      if (reminders.getSettings().enabled) await reminders.syncGeofences(items.map(toReminderPlace));
      if (!cancelled) {
        setSettings(reminders.getSettings());
        setPermission(reminders.getPermission());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadPlaces, reminders]);

  const applySettings = useCallback(
    async (patch: Partial<NearbyReminderSettings>) => {
      setBusy(true);
      setNotice(null);
      try {
        const next = await reminders.updateSettings(patch);
        hapticLight('select');
        setSettings(next);
        await reminders.syncGeofences(places.map(toReminderPlace));
        setSettings(reminders.getSettings());
        setPermission(reminders.getPermission());
      } catch (err) {
        setError(toUserMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [places, reminders],
  );

  const toggleEnabled = useCallback(
    async (enabled: boolean) => {
      setBusy(true);
      setNotice(null);
      try {
        const result = await reminders.setEnabled(enabled, places);
        hapticLight(enabled ? 'success' : 'select');
        setSettings(result.settings);
        setPermission(result.permission);
        const hint = PERMISSION_HINTS[result.permission];
        if (enabled && hint) setNotice(hint);
        else if (enabled && result.settings.enabled) setNotice('근처 알림을 켰어요. 담아 둔 곳 20곳까지 살펴봐요.');
      } catch (err) {
        setError(toUserMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [places, reminders],
  );

  const shiftHour = useCallback(
    (field: 'startMinute' | 'endMinute', deltaHours: number) => {
      const current = settings.quietHours[field];
      const next = (current + deltaHours * 60 + 24 * 60) % (24 * 60);
      void applySettings({ quietHours: { ...settings.quietHours, [field]: next } });
    },
    [applySettings, settings.quietHours],
  );

  const checkNearby = useCallback(async () => {
    setChecking(true);
    setNotice(null);
    setNearby(null);
    try {
      const permissionBefore = reminders.getPermission();
      const result = await reminders.checkNow(places.map(toReminderPlace));
      if (!result.location) {
        setNotice('현재 위치를 확인하지 못했어요. 기기 설정에서 위치 권한을 확인해 주세요.');
        return;
      }
      if (permissionBefore === 'unavailable') setPermission('granted');
      setNearby(result.nearby);
      if (!result.nearby.length) {
        setNotice(`반경 ${settings.radiusM}m 안에 담아 둔 곳이 없어요.`);
      }
    } finally {
      setChecking(false);
    }
  }, [places, reminders, settings.radiusM]);

  const sendTest = useCallback(async () => {
    const first = nearby?.[0];
    if (!first) return;
    try {
      await reminders.sendTestNotification(first.place, first.distanceM);
      setNotice('테스트 알림을 보냈어요. 알림을 누르면 이 장소 상세로 열려요.');
    } catch (err) {
      setError(toUserMessage(err));
    }
  }, [nearby, reminders]);

  const enabled = settings.enabled;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <PressableScale hitSlop={8} accessibilityRole="button" accessibilityLabel="뒤로" onPress={onClose} style={styles.back}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </PressableScale>
        <View style={styles.headerText}>
          <Text style={styles.title}>내 주변</Text>
          <Text style={styles.subtitle}>저장한 곳과 새로 가볼 곳을 찾아요</Text>
        </View>
        {busy ? <ActivityIndicator color={colors.accent} /> : null}
      </View>

      {notice ? (
        <View style={styles.notice}>
          <Ionicons name="information-circle-outline" size={14} color={colors.accentDark} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}
      {error ? (
        <View style={[styles.notice, styles.errorNotice]}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}>
        <NearbyDiscoveryCard api={api} initialKind={initialKind} onSaved={() => { void loadPlaces(); onSaved(); }} />
        <View style={styles.card}>
          <Text style={styles.cardTitle}>가까운 저장 장소</Text>
            <Text style={styles.cardHint}>반경 {settings.radiusM}m 안의 저장 장소 중 아직 안 가본 곳을 확인해요.</Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="지금 내 주변 확인"
            onPress={() => void checkNearby()}
            style={[styles.primaryButton, checking ? styles.primaryButtonBusy : null]}
            disabled={checking}
          >
            {checking ? <ActivityIndicator color={colors.onPrimary} /> : <Ionicons name="navigate" size={16} color={colors.onPrimary} />}
            <Text style={styles.primaryText}>{checking ? '확인 중…' : '내 주변 가볼 곳 보기'}</Text>
          </PressableScale>

          {nearby && nearby.length > 0 ? (
            <View style={styles.nearbyList}>
              {nearby.map((item) => (
                <PressableScale
                  key={item.place.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.place.name} 상세 보기`}
                  onPress={() => {
                    const place = places.find((candidate) => candidate.id === item.place.id);
                    if (place) onSelectPlace(place);
                  }}
                  style={styles.nearbyRow}
                >
                  <View style={styles.nearbyBody}>
                    <Text style={styles.nearbyName} numberOfLines={1}>
                      {item.place.name}
                    </Text>
                    <Text style={styles.nearbyMeta}>
                      {formatDistance(item.distanceM)} · {item.place.region ?? '지역 미지정'}
                      {item.evaluation.notify ? '' : ` · ${DECISION_LABELS[item.evaluation.reason] ?? ''}`}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} />
                </PressableScale>
              ))}
              <PressableScale accessibilityRole="button" accessibilityLabel="테스트 알림 보내기" onPress={() => void sendTest()} style={styles.ghostButton}>
                <Text style={styles.ghostText}>가장 가까운 곳으로 테스트 알림 보내기</Text>
              </PressableScale>
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.rowText}>
              <Text style={styles.cardTitle}>가고 싶은 곳 근처 알림</Text>
              <Text style={styles.cardHint}>
                아직 안 가본 저장 장소가 가까워지면 알려드려요.
              </Text>
            </View>
            <Switch
              accessibilityLabel="근처 알림 켜기"
              value={enabled}
              onValueChange={(value) => void toggleEnabled(value)}
              trackColor={{ false: colors.line, true: colors.accentSoft }}
              thumbColor={enabled ? colors.accent : colors.white}
            />
          </View>
          {enabled ? (
            <Text style={styles.statusLine}>아직 안 가본 장소 중 가까운 20곳까지 알려드려요.</Text>
          ) : null}
          {permission === 'foreground_only' || permission === 'notifications_denied' || permission === 'denied' ? (
            <PressableScale accessibilityRole="button" style={styles.ghostButton}
              onPress={() => void Linking.openSettings().catch(() => setError('기기의 설정 앱에서 땅콩 권한을 확인해 주세요.'))}>
              <Text style={styles.ghostText}>앱 설정 열기</Text>
            </PressableScale>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>알림 반경</Text>
          <Text style={styles.cardHint}>이 거리 안에 들어오면 알려드려요.</Text>
          <View style={styles.segment}>
            {RADIUS_OPTIONS.map((option) => {
              const on = settings.radiusM === option.value;
              return (
                <PressableScale
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => void applySettings({ radiusM: option.value })}
                  containerStyle={styles.segmentSlot} style={[styles.segmentItem, on ? styles.segmentItemOn : null]}
                >
                  <Text style={[styles.segmentText, on ? styles.segmentTextOn : null]}>{option.label}</Text>
                </PressableScale>
              );
            })}
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.rowText}>
              <Text style={styles.cardTitle}>조용한 시간</Text>
              <Text style={styles.cardHint}>
                {settings.quietHours.enabled
                  ? `${minutesToLabel(settings.quietHours.startMinute)}~${minutesToLabel(settings.quietHours.endMinute)}에는 알림이 오지 않아요.`
                  : '조용한 시간 없이 하루 종일 알림을 받아요.'}
              </Text>
            </View>
            <Switch
              accessibilityLabel="조용한 시간 켜기"
              value={settings.quietHours.enabled}
              onValueChange={(value) => void applySettings({ quietHours: { ...settings.quietHours, enabled: value } })}
              trackColor={{ false: colors.line, true: colors.accentSoft }}
              thumbColor={settings.quietHours.enabled ? colors.accent : colors.white}
            />
          </View>
          {settings.quietHours.enabled ? (
            <View style={styles.stepperRow}>
              <View style={styles.stepper}>
                <Text style={styles.stepperLabel}>시작</Text>
                <PressableScale hitSlop={6} accessibilityRole="button" accessibilityLabel="시작 시간 한 시간 앞으로" onPress={() => shiftHour('startMinute', -1)} style={styles.stepButton}>
                  <Ionicons name="remove" size={16} color={colors.inkSoft} />
                </PressableScale>
                <Text style={styles.stepValue}>{minutesToLabel(settings.quietHours.startMinute)}</Text>
                <PressableScale hitSlop={6} accessibilityRole="button" accessibilityLabel="시작 시간 한 시간 뒤로" onPress={() => shiftHour('startMinute', 1)} style={styles.stepButton}>
                  <Ionicons name="add" size={16} color={colors.inkSoft} />
                </PressableScale>
              </View>
              <View style={styles.stepper}>
                <Text style={styles.stepperLabel}>끝</Text>
                <PressableScale hitSlop={6} accessibilityRole="button" accessibilityLabel="끝 시간 한 시간 앞으로" onPress={() => shiftHour('endMinute', -1)} style={styles.stepButton}>
                  <Ionicons name="remove" size={16} color={colors.inkSoft} />
                </PressableScale>
                <Text style={styles.stepValue}>{minutesToLabel(settings.quietHours.endMinute)}</Text>
                <PressableScale hitSlop={6} accessibilityRole="button" accessibilityLabel="끝 시간 한 시간 뒤로" onPress={() => shiftHour('endMinute', 1)} style={styles.stepButton}>
                  <Ionicons name="add" size={16} color={colors.inkSoft} />
                </PressableScale>
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.rowText}>
              <Text style={styles.cardTitle}>하루 최대 알림</Text>
              <Text style={styles.cardHint}>같은 장소는 {settings.cooldownHours}시간에 한 번만 알려드려요.</Text>
            </View>
            <View style={styles.counter}>
              <PressableScale hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="하루 최대 알림 줄이기"
                onPress={() => void applySettings({ maxPerDay: settings.maxPerDay - 1 })}
                style={styles.stepButton}
              >
                <Ionicons name="remove" size={16} color={colors.inkSoft} />
              </PressableScale>
              <Text style={styles.stepValue}>{settings.maxPerDay}회</Text>
              <PressableScale hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="하루 최대 알림 늘리기"
                onPress={() => void applySettings({ maxPerDay: settings.maxPerDay + 1 })}
                style={styles.stepButton}
              >
                <Ionicons name="add" size={16} color={colors.inkSoft} />
              </PressableScale>
            </View>
          </View>
        </View>

        <Text style={styles.privacyNote}>저장 장소 근처 알림은 기기에서 처리해요. 주변 행사 검색에는 대략적인 현재 위치를 사용하고, '가까운 순' 장소 검색에서는 기준 좌표(내 위치·지도 중심)를 카카오에 함께 보내요. 서버에는 저장하지 않아요.</Text>
        <LegalLinks note="위치 정보 처리와 계정 삭제 방법은 정책 문서에 있어요." />
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  notice: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  noticeText: { ...typography.micro, color: colors.accentDark, flex: 1, fontWeight: '400', lineHeight: 17 },
  errorNotice: { backgroundColor: colors.dangerSoft },
  errorText: { ...typography.micro, color: colors.danger, flex: 1, fontWeight: '400' },
  content: { padding: spacing.lg, gap: spacing.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  rowBetween: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  rowText: { flex: 1, gap: 3 },
  cardTitle: { ...typography.subtitle, color: colors.ink },
  cardHint: { ...typography.small, color: colors.inkSoft, lineHeight: 19 },
  statusLine: { ...typography.micro, color: colors.accentDark, fontWeight: '400' },
  segment: { flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.pill, padding: 3, gap: 2 },
  segmentSlot: { flex: 1 },
  segmentItem: { alignItems: 'center', paddingVertical: 7, borderRadius: radius.pill },
  segmentItemOn: { backgroundColor: colors.surface },
  segmentText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  segmentTextOn: { color: colors.ink },
  stepperRow: { flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepperLabel: { ...typography.micro, color: colors.inkFaint },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: { ...typography.subtitle, color: colors.ink, minWidth: 52, textAlign: 'center' },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    borderRadius: radius.pill,
    paddingVertical: 14,
    marginTop: spacing.xs,
  },
  primaryButtonBusy: { opacity: 0.7 },
  primaryText: { ...typography.subtitle, color: colors.onPrimary },
  nearbyList: { gap: spacing.xs, marginTop: spacing.xs },
  nearbyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  nearbyBody: { flex: 1, gap: 2 },
  nearbyName: { ...typography.body, color: colors.ink, fontWeight: '600' },
  nearbyMeta: { ...typography.micro, color: colors.inkSoft, fontWeight: '400' },
  ghostButton: { alignItems: 'center', paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.surfaceMuted, marginTop: spacing.xs },
  ghostText: { ...typography.small, color: colors.inkSoft, fontWeight: '600' },
  privacyNote: { ...typography.micro, color: colors.inkFaint, fontWeight: '400', textAlign: 'center', lineHeight: 17, marginTop: spacing.sm },
});
