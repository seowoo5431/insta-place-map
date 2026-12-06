import {  useState, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Coord as LatLng, Region } from '@mj-studio/react-native-naver-map';
import { spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { Pop } from './FadeView';

export function RouteSchematicMap({ region, pins, line }: {
  region: Region;
  pins: { id: string; title: string; coordinate: LatLng }[];
  line: LatLng[];
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const project = (point: LatLng) => ({
    x: size.width * (0.5 + 0.76 * (point.longitude - region.longitude) / region.longitudeDelta),
    y: size.height * (0.5 - 0.76 * (point.latitude - region.latitude) / region.latitudeDelta),
  });
  return (
    <View style={styles.canvas} onLayout={(event) => {
      const { width, height } = event.nativeEvent.layout;
      setSize({ width, height });
    }}>
      {size.width > 0 && line.slice(0, -1).map((start, index) => {
        const end = line[index + 1];
        if (!end) return null;
        const from = project(start);
        const to = project(end);
        const width = Math.hypot(to.x - from.x, to.y - from.y);
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        return <View key={index} style={[styles.line, {
          width, left: (from.x + to.x - width) / 2, top: (from.y + to.y) / 2 - 1.5,
          transform: [{ rotate: `${angle}rad` }],
        }]} />;
      })}
      {size.width > 0 && pins.map((pin, index) => {
        const { x, y } = project(pin.coordinate);
        return (
          <View key={pin.id} accessible accessibilityLabel={`${index + 1}. ${pin.title}`}
            style={[styles.pinPosition, { left: x - 12, top: y - 12 }]}>
            <Pop trigger={index} style={styles.pin}>
              <Text style={styles.number}>{index + 1}</Text>
            </Pop>
          </View>
        );
      })}
      {pins.length > 0 ? <Text style={styles.label}>도식 지도 · 직선 연결</Text> : null}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  canvas: { flex: 1, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  line: { position: 'absolute', height: 3, backgroundColor: colors.coralDark },
  pinPosition: { position: 'absolute' },
  pin: {
    width: 24, height: 24, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ink,
  },
  number: { ...typography.micro, color: colors.onPrimary },
  label: { position: 'absolute', bottom: spacing.sm, right: spacing.sm, ...typography.micro, color: colors.inkSoft },
});
