/**
 * 지도 핀 클러스터 계산(순수 함수).
 *
 * 줌 레벨(`region.latitudeDelta`)이 넓을 때 가까이 모인 핀을 하나의 숫자 배지(`+3`)로 묶는다.
 * 지도를 확대해 반경이 작아지면 자연히 다시 흩어진다. 화면·마커와 분리해 node 테스트로 고정한다.
 *
 * - 반경은 화면 세로 길이의 약 1/10(`latitudeDelta × 111.3km × 0.10`)이다.
 *   같은 반경 안에서 **모든 멤버**가 서로 가까울 때만 묶어, 여러 동네를 한 덩어리로 삼키지 않는다.
 * - `focusId`(선택한 핀)는 절대 묶지 않는다. 선택한 핀이 배지 속으로 사라지면 안 된다.
 * - `CLUSTER_MIN_DELTA`보다 확대되면 클러스터링을 끈다(핀 하나하나가 읽히는 줌).
 */

export interface PinPoint {
  id: string;
  latitude: number;
  longitude: number;
}

export interface PinCluster {
  /** 멤버 id를 정렬해 만든 안정적인 키. */
  id: string;
  latitude: number;
  longitude: number;
  count: number;
  memberIds: string[];
}

export interface ClusterResult {
  clusters: PinCluster[];
  singles: PinPoint[];
}

export interface ClusterOptions {
  /** 지금 지도의 세로 범위(도). */
  latitudeDelta: number;
  /** 선택한 핀은 묶지 않는다. */
  focusId?: string | null;
  /** 이 값보다 확대되면 묶지 않는다(기본 0.012). */
  minDelta?: number;
  /** 반경 비율(기본 0.10). */
  radiusRatio?: number;
}

export const CLUSTER_MIN_DELTA = 0.012;
export const CLUSTER_RADIUS_RATIO = 0.1;
/** 지구 둘레 기준 1도당 위도 거리(m). */
const METERS_PER_DEGREE = 111_320;

export function distanceMeters(a: PinPoint, b: PinPoint): number {
  const midLat = ((a.latitude + b.latitude) / 2) * (Math.PI / 180);
  const dy = (a.latitude - b.latitude) * METERS_PER_DEGREE;
  const dx = (a.longitude - b.longitude) * METERS_PER_DEGREE * Math.cos(midLat);
  return Math.sqrt(dx * dx + dy * dy);
}

/** 지도 세로 범위 → 묶음 반경(m). */
export function clusterRadiusMeters(latitudeDelta: number, radiusRatio: number = CLUSTER_RADIUS_RATIO): number {
  const span = Math.max(0, latitudeDelta) * METERS_PER_DEGREE;
  return span * Math.max(0, radiusRatio);
}

/** 클러스터 배지 글자: 숨은 핀 수(`+3`). 2개를 묶으면 `+1`. */
export function clusterLabel(count: number): string {
  return `+${Math.max(1, Math.round(count) - 1)}`;
}

/** 묶인 핀을 풀어 볼 때 이동할 영역. 현재 범위의 45%로 당겨 본다(최소 0.003도). */
export function clusterZoomRegion(
  cluster: Pick<PinCluster, 'latitude' | 'longitude'>,
  current: { latitudeDelta: number; longitudeDelta: number },
): { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } {
  return {
    latitude: cluster.latitude,
    longitude: cluster.longitude,
    latitudeDelta: Math.max(0.003, current.latitudeDelta * 0.45),
    longitudeDelta: Math.max(0.003, current.longitudeDelta * 0.45),
  };
}

/** 핀들을 모두 담는 영역(카테고리 필터를 바꿀 때 자동 맞춤). 핀이 없으면 null. */
export function fitRegionToPoints(
  points: PinPoint[],
  options: { padding?: number; minDelta?: number; singleDelta?: number } = {},
): { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } | null {
  if (points.length === 0) return null;
  const padding = options.padding ?? 1.6;
  const minDelta = options.minDelta ?? 0.004;
  const singleDelta = options.singleDelta ?? 0.01;
  const lats = points.map((point) => point.latitude);
  const lngs = points.map((point) => point.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * padding, minDelta, points.length === 1 ? singleDelta : 0),
    longitudeDelta: Math.max((maxLng - minLng) * padding, minDelta, points.length === 1 ? singleDelta : 0),
  };
}

/**
 * 핀 목록을 클러스터와 낱개로 나눈다.
 *
 * 입력 순서를 유지하고, 결과 id는 멤버 id를 정렬해 만들어 같은 입력이면 항상 같은 값이다.
 */
export function clusterPins(points: PinPoint[], options: ClusterOptions): ClusterResult {
  const minDelta = options.minDelta ?? CLUSTER_MIN_DELTA;
  if (!(options.latitudeDelta > minDelta)) {
    return { clusters: [], singles: [...points] };
  }
  const radius = clusterRadiusMeters(options.latitudeDelta, options.radiusRatio);
  if (radius <= 0) {
    return { clusters: [], singles: [...points] };
  }

  const groups: PinPoint[][] = [];
  const singles: PinPoint[] = [];
  for (const point of points) {
    if (options.focusId && point.id === options.focusId) {
      singles.push(point);
      continue;
    }
    const target = groups.find((group) => group.every((member) => distanceMeters(member, point) <= radius));
    if (target) {
      target.push(point);
    } else {
      groups.push([point]);
    }
  }

  const clusters: PinCluster[] = [];
  for (const group of groups) {
    if (group.length < 2) {
      singles.push(group[0] as PinPoint);
      continue;
    }
    const memberIds = group.map((member) => member.id).sort();
    clusters.push({
      id: `cluster:${memberIds.join('+')}`,
      latitude: group.reduce((sum, member) => sum + member.latitude, 0) / group.length,
      longitude: group.reduce((sum, member) => sum + member.longitude, 0) / group.length,
      count: group.length,
      memberIds,
    });
  }
  // 원래 순서를 유지한다(애니메이션·테스트에서 순서가 흔들리지 않게).
  const order = new Map(points.map((point, index) => [point.id, index]));
  clusters.sort((a, b) => (order.get(a.memberIds[0] as string) ?? 0) - (order.get(b.memberIds[0] as string) ?? 0));
  return { clusters, singles };
}
