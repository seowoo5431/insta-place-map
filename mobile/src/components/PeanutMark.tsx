import { StyleSheet, View } from 'react-native';

import { colors } from '../theme';

/**
 * 땅콩 시그니처 표식(2026-12-22 언슬롭 2차) — 두 쪽 타원을 맞붙인 작은 땅콩 한 알(약 12×10px).
 * 시트·폴더 제목 앞의 장식 색 점을 대신해 앱 전체에서 같은 표식 하나만 반복한다.
 * 허니색 땅콩 채움(#F5A623)에 진한 허니(#8A5300) 얇은 테두리.
 */
export function PeanutMark({ style }: { style?: object }) {
  return (
    <View style={[styles.wrap, style]} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.lobe, styles.left]} />
      <View style={[styles.lobe, styles.right]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 14, height: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  lobe: {
    width: 8,
    height: 9,
    borderRadius: 999, borderCurve: 'continuous',
    backgroundColor: colors.peanut,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  left: { transform: [{ rotate: '-24deg' }], marginRight: -3 },
  right: { transform: [{ rotate: '24deg' }], marginLeft: -3 },
});
