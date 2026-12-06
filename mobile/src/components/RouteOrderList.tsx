import { useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Pressable, View, type LayoutRectangle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

interface Props<T> {
  items: T[];
  itemKey: (item: T) => string;
  itemName: (item: T) => string;
  onMove: (from: number, to: number) => void;
  onDragging: (active: boolean) => void;
  children: (item: T, index: number) => ReactNode;
}

/** 손잡이로 끌거나 위·아래 버튼으로 방문 순서를 바꾼다. */
export function RouteOrderList<T>({ items, itemKey, itemName, onMove, onDragging, children }: Props<T>) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const layouts = useRef(new Map<string, LayoutRectangle>());
  const dragStart = useRef(0);
  const [drag, setDrag] = useState<{ key: string; offset: number } | null>(null);
  const finish = () => {
    onDragging(false);
    setDrag(null);
  };

  return (
    <View>
      {items.map((item, index) => {
        const key = itemKey(item);
        const name = itemName(item);
        return (
          <View
            key={key}
            onLayout={(event) => layouts.current.set(key, event.nativeEvent.layout)}
            style={[styles.row, drag?.key === key && {
              zIndex: 1,
              backgroundColor: colors.surfaceMuted,
              transform: [{ translateY: drag.offset }],
            }]}
          >
            <View style={styles.body}>{children(item, index)}</View>
            {items.length > 1 ? (
              <View style={styles.controls}>
                <View
                  onStartShouldSetResponder={() => true}
                  onResponderGrant={(event) => {
                    dragStart.current = event.nativeEvent.pageY;
                    setDrag({ key, offset: 0 });
                    onDragging(true);
                  }}
                  onResponderMove={(event) => setDrag({ key, offset: event.nativeEvent.pageY - dragStart.current })}
                  onResponderRelease={(event) => {
                    const row = layouts.current.get(key);
                    if (row) {
                      const target = row.y + row.height / 2 + event.nativeEvent.pageY - dragStart.current;
                      let closest = index;
                      let best = Math.abs(target - row.y - row.height / 2);
                      items.forEach((candidate, position) => {
                        const layout = layouts.current.get(itemKey(candidate));
                        if (!layout) return;
                        const distance = Math.abs(target - layout.y - layout.height / 2);
                        if (distance < best) {
                          closest = position;
                          best = distance;
                        }
                      });
                      onMove(index, closest);
                    }
                    finish();
                  }}
                  onResponderTerminate={finish}
                  onResponderTerminationRequest={() => false}
                  style={styles.control}
                >
                  <Ionicons name="reorder-three" size={22} color={colors.inkSoft} />
                </View>
                {([-1, 1] as const).map((step) => {
                  const target = index + step;
                  const disabled = target < 0 || target >= items.length;
                  return (
                    <Pressable
                      key={step}
                      accessibilityRole="button"
                      accessibilityLabel={`${name} ${step < 0 ? '위로' : '아래로'} 이동`}
                      accessibilityState={{ disabled }}
                      disabled={disabled}
                      onPress={() => onMove(index, target)}
                      style={styles.control}
                    >
                      <Ionicons name={step < 0 ? 'chevron-up' : 'chevron-down'} size={16} color={disabled ? colors.line : colors.inkSoft} />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  body: { flex: 1 },
  controls: { flexDirection: 'row', alignItems: 'center' },
  control: { width: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
