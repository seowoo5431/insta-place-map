import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { PlaceStatus } from '../api/types';
import { colors, radius, shadow, typography } from '../theme';

/**
 * 지도 핀 — iOS 기본 풍선 핀(`MKPinAnnotationView`) 대신 쓰는 작은 커스텀 마커.
 *
 * - 머리: 흰 테두리 2px 원 + 안쪽 점. `가고 싶은 곳`은 앰버, `다녀온 곳`은 민트.
 * - 선택된 핀은 차콜(#191F28)로 채우고 한 단계 크게 해 강조한다(안쪽 점은 상태 색 유지).
 * - 이름표: 11px 볼드 한 줄, 최대 너비 96 — 지도 위에서 글자가 넘치지 않게 자른다.
 * - 꼬리(삼각형) 끝이 좌표를 가리키므로 지도에서는 `anchor={{ x: 0.5, y: 1 }}` 로 붙인다.
 *   (이름표 높이가 달라져도 꼬리 끝은 항상 같은 자리다)
 *
 * 도식 지도(`SchematicMap`)도 같은 부품을 써서 두 지도의 핀이 똑같이 보이게 한다.
 */
export const PIN_AMBER = '#F59E0B';
export const PIN_MINT = '#10B981';
export const PIN_SELECTED = '#191F28';

/** 이름표 + 머리 + 꼬리 높이(도식 지도에서 좌표에 꼬리 끝을 맞출 때 쓴다). */
export const MAP_PIN_TIP_OFFSET_Y = 46;
export const MAP_PIN_MAX_WIDTH = 96;

export interface MapPinProps {
  label?: string | null;
  status: PlaceStatus;
  active?: boolean;
  /** 이름표를 붙일지. 핀이 많은 지도에서는 끄고 선택된 핀만 이름을 보여 준다. */
  showLabel?: boolean;
  style?: StyleProp<ViewStyle>;
}

function fillFor(status: PlaceStatus, active: boolean): string {
  if (active) return PIN_SELECTED;
  return status === 'visited' ? PIN_MINT : PIN_AMBER;
}

export function MapPin({ label, status, active = false, showLabel = true, style }: MapPinProps) {
  const fill = fillFor(status, active);
  const statusFill = status === 'visited' ? PIN_MINT : PIN_AMBER;
  const name = (label ?? '').trim();
  const withLabel = showLabel && name.length > 0;

  return (
    <View style={[styles.wrap, style]} pointerEvents="none">
      {withLabel ? (
        <View style={[styles.capsule, active ? styles.capsuleActive : null]}>
          <Text
            style={[styles.capsuleText, active ? styles.capsuleTextActive : null]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {name}
          </Text>
        </View>
      ) : null}
      <View style={[styles.head, active ? styles.headActive : null, { backgroundColor: fill }]}>
        <View style={[styles.dot, { backgroundColor: active ? statusFill : colors.white }]} />
      </View>
      <View style={[styles.tail, { borderTopColor: fill }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  capsule: {
    maxWidth: MAP_PIN_MAX_WIDTH,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    marginBottom: 3,
    ...shadow.card,
  },
  capsuleActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  capsuleText: { ...typography.micro, fontSize: 11, lineHeight: 14, color: colors.ink, fontWeight: '700' },
  capsuleTextActive: { color: colors.white },
  head: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.card,
  },
  headActive: { width: 24, height: 24, borderRadius: 12 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  tail: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderTopWidth: 5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
});
