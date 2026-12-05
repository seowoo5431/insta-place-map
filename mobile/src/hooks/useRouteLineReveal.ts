import { useEffect, useRef, useState } from 'react';
import { routeLineAtProgress } from '../utils/routePlan';

type Coordinate = Parameters<typeof routeLineAtProgress>[0][number];
const DURATION_MS = 240;
const FRAME_INTERVAL_MS = 32;

/** 계산된 경로가 바뀔 때만 그린다. 지도에는 초당 약 30프레임 이하로 좌표를 전달한다. */
export function useRouteLineReveal(points: Coordinate[], enabled: boolean): Coordinate[] {
  const key = JSON.stringify(points);
  const count = points.length;
  const previousKey = useRef<string | null>(null);
  const [frame, setFrame] = useState({ key: '', progress: 1 });

  useEffect(() => {
    const changed = previousKey.current !== key;
    previousKey.current = key;
    if (!enabled || count < 2 || !changed) {
      setFrame({ key, progress: 1 });
      return;
    }
    const start = performance.now();
    let lastUpdate = 0;
    let request: number;
    const advance = () => {
      const elapsed = performance.now() - start;
      const progress = Math.min(1, elapsed / DURATION_MS);
      if (elapsed - lastUpdate >= FRAME_INTERVAL_MS || progress === 1) {
        lastUpdate = elapsed;
        setFrame({ key, progress });
      }
      if (progress < 1) request = requestAnimationFrame(advance);
    };
    request = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(request);
  }, [count, enabled, key]);

  return enabled ? routeLineAtProgress(points, frame.key === key ? frame.progress : 0) : points;
}
