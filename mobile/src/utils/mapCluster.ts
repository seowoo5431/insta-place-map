/**
 * 지도 핀 클러스터·뷰포트 계산(순수 함수).
 *
 * 줌 레벨이 넓을 때 가까이 모인 핀을 하나의 숫자 배지로 묶는다(2026-12-14 개편: `+3` 이 아니라
 * **묶인 실제 개수** `3`). 지도를 확대해 반경이 작아지면 자연히 다시 흩어진다.
 * 화면·마커와 분리해 node 테스트로 고정한다.
 *
 * - 클러스터 반경은 **화면 픽셀**로 정한다(#34). 지도에 그려지는 화면 크기와 가로·세로 범위를
 *   함께 받아, 두 핀이 화면에서 `cellPx`(기본 54px) 안에 있으면 묶는다. 예전에는 세로 범위
 *   (`latitudeDelta`)만 보고 반경을 정해서, 가로로 넓은 기기·가로 화면에서 핀이 겹쳤다.
 *   화면 크기를 넘기지 않으면 예전 방식(세로 범위의 10%)으로 계산한다.
 * - 같은 반경 안에서 **모든 멤버**가 서로 가까울 때만 묶어, 여러 동네를 한 덩어리로 삼키지 않는다.
 * - `focusId`(선택한 핀)는 절대 묶지 않는다. 선택한 핀이 배지 속으로 사라지면 안 된다.
 * - `CLUSTER_MIN_DELTA`보다 확대되면 클러스터링을 끈다(핀 하나하나가 읽히는 줌).
 * - `cullPins`는 지금 보이는 영역(여백 포함) 밖의 핀을 그리지 않게 걸러 낸다(#33).
 *
 * `cellPx`(54)는 핀 지름과 손가락을 함께 본 값이다 — 중간 줌의 아이콘 핀 28px 두 개가
 * 붙지 않으려면 중심 간격이 28px보다 커야 하고, 배지도 손가락(44px)보다 작으면 안 된다.
 * `CLUSTER_MIN_DELTA`(0.007)는 골목·블록(가로 700m 안팎)까지 확대하면 묶음을 풀어,
 * 동네 단위에서 사진 핀이 하나씩 읽히게 한다.
 */

import { clusterBadgeCount } from './clusterBadge';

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

/** 지도 화면에 그려지는 영역(px). 세로만 있으면 예전 반경 계산을 쓴다. */
export interface MapScreenSize {
  width: number;
  height: number;
}

export interface ClusterOptions {
  /** 지금 지도의 세로 범위(도). */
  latitudeDelta: number;
  /** 지금 지도의 가로 범위(도). 화면 크기와 함께 주면 픽셀 클러스터링을 한다. */
  longitudeDelta?: number;
  /** 지도 화면 크기(px). 주면 `cellPx` 기준으로 묶는다. */
  screen?: MapScreenSize | null;
  /** 화면에서 이만큼(px) 가까우면 묶는다(기본 44px). */
  cellPx?: number;
  /** 선택한 핀은 묶지 않는다. */
  focusId?: string | null;
  /** 이 값보다 확대되면 묶지 않는다(기본 0.012). */
  minDelta?: number;
  /** 화면 크기를 모를 때 쓰는 예전 반경 비율(기본 0.10). */
  radiusRatio?: number;
}

export const CLUSTER_MIN_DELTA = 0.007;
export const CLUSTER_RADIUS_RATIO = 0.1;
/** 화면에서 이 거리(px) 안의 핀을 한 배지로 묶는다. 배지(40px)가 서로 붙지 않고 손가락(44px)보다 큰 기준. */
export const CLUSTER_CELL_PX = 54;
/** 지구 둘레 기준 1도당 위도 거리(m). */
const METERS_PER_DEGREE = 111_320;

export function distanceMeters(a: Pick<PinPoint, 'latitude' | 'longitude'>, b: Pick<PinPoint, 'latitude' | 'longitude'>): number {
  const midLat = ((a.latitude + b.latitude) / 2) * (Math.PI / 180);
  const dy = (a.latitude - b.latitude) * METERS_PER_DEGREE;
  const dx = (a.longitude - b.longitude) * METERS_PER_DEGREE * Math.cos(midLat);
  return Math.sqrt(dx * dx + dy * dy);
}

/** 지도 세로 범위 → 묶음 반경(m). 화면 크기를 모를 때만 쓰는 예전 계산. */
export function clusterRadiusMeters(latitudeDelta: number, radiusRatio: number = CLUSTER_RADIUS_RATIO): number {
  const span = Math.max(0, latitudeDelta) * METERS_PER_DEGREE;
  return span * Math.max(0, radiusRatio);
}

/**
 * 지도 범위·화면 크기로 1px이 몇 m인지(가로·세로).
 *
 * 네이버 지도는 메르카토르로 그리지만, 한 화면(수 km) 안에서는 위도 보정만 해도 충분하다.
 * 값이 0이거나 없으면 null(픽셀 계산 불가).
 */
export function metersPerPixel(
  view: { latitudeDelta: number; longitudeDelta: number; screen: MapScreenSize },
): { x: number; y: number } | null {
  const { latitudeDelta, longitudeDelta, screen } = view;
  if (!(latitudeDelta > 0) || !(longitudeDelta > 0)) return null;
  if (!(screen.width > 0) || !(screen.height > 0)) return null;
  return {
    y: (latitudeDelta * METERS_PER_DEGREE) / screen.height,
    // 경도 1도는 위도에 따라 짧아진다. 화면 중심 위도는 호출부에서 이미 범위에 반영돼 있다.
    x: (longitudeDelta * METERS_PER_DEGREE) / screen.width,
  };
}

/** 두 핀이 지도 화면에서 떨어진 거리(px). 화면 크기·범위를 모르면 null. */
export function pixelDistance(
  a: Pick<PinPoint, 'latitude' | 'longitude'>,
  b: Pick<PinPoint, 'latitude' | 'longitude'>,
  view: { latitudeDelta: number; longitudeDelta: number; screen: MapScreenSize },
): number | null {
  const scale = metersPerPixel(view);
  if (!scale) return null;
  const midLat = ((a.latitude + b.latitude) / 2) * (Math.PI / 180);
  const dyMeters = Math.abs(a.latitude - b.latitude) * METERS_PER_DEGREE;
  const dxMeters = Math.abs(a.longitude - b.longitude) * METERS_PER_DEGREE * Math.cos(midLat);
  const dx = dxMeters / scale.x;
  const dy = dyMeters / scale.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/** 클러스터 배지 글자: 묶인 **실제 개수**(`2`, `3`, `12`). 쏙핀과 같은 표기. */
export function clusterLabel(count: number): string {
  return String(clusterBadgeCount(count));
}

/**
 * 묶인 핀을 풀어 볼 때 이동할 영역.
 *
 * `members`(묶인 핀 좌표)를 주면 그 묶음이 **화면에 펼쳐지는** 영역으로 간다 — 한 번 탭에
 * 묶음이 풀리고(클러스터링이 꺼지는 줌), 핀이 화면을 가득 채우지 않게 여백을 둔다.
 * 주지 않으면 예전처럼 현재 범위의 45%로 당겨 본다(최소 0.003도).
 */
export function clusterZoomRegion(
  cluster: Pick<PinCluster, 'latitude' | 'longitude'>,
  current: { latitudeDelta: number; longitudeDelta: number },
  members?: Pick<PinPoint, 'latitude' | 'longitude'>[],
): { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } {
  if (members && members.length >= 2) {
    const fit = fitRegionToPoints(
      members.map((member, index) => ({ id: String(index), latitude: member.latitude, longitude: member.longitude })),
      { padding: 1.15, minDelta: 0.0025, singleDelta: 0.0025 },
    );
    if (fit) {
      // 한 번에 묶음이 풀리도록 클러스터링이 꺼지는 줌보다 넓히지 않는다(멀리서 눌러도 바로 펼쳐진다).
      const maxLat = Math.min(current.latitudeDelta, CLUSTER_MIN_DELTA * 0.95);
      const maxLng = Math.min(current.longitudeDelta, CLUSTER_MIN_DELTA * 0.95);
      return {
        latitude: fit.latitude,
        longitude: fit.longitude,
        latitudeDelta: Math.max(0.0025, Math.min(fit.latitudeDelta, maxLat)),
        longitudeDelta: Math.max(0.0025, Math.min(fit.longitudeDelta, maxLng)),
      };
    }
  }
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

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * 지금 화면에 보이는 영역(여백 포함) 밖의 핀을 걸러 낸다(#33).
 *
 * 5,000곳을 저장해도 지도에는 화면 근처 핀만 그린다. `padding`은 범위의 비율(기본 0.12)로,
 * 조금 밖의 핀은 남겨 두어 지도를 살짝 움직였을 때 핀이 튀어나오지 않게 한다.
 * 선택한 핀(`keepIds`)은 밖에 있어도 남긴다(카메라가 그 핀으로 이동하는 중일 수 있다).
 */
export function cullPins(
  points: PinPoint[],
  bounds: MapBounds | null | undefined,
  options: { padding?: number; keepIds?: (string | null | undefined)[] } = {},
): PinPoint[] {
  if (!bounds) return [...points];
  const { west, south, east, north } = bounds;
  if (![west, south, east, north].every((value) => Number.isFinite(value))) return [...points];
  if (east <= west || north <= south) return [...points];
  const padding = Math.max(0, options.padding ?? 0.12);
  const padLat = (north - south) * padding;
  const padLng = (east - west) * padding;
  const keep = new Set((options.keepIds ?? []).filter(Boolean).map(String));
  return points.filter((point) => {
    if (keep.has(point.id)) return true;
    return (
      point.longitude >= west - padLng &&
      point.longitude <= east + padLng &&
      point.latitude >= south - padLat &&
      point.latitude <= north + padLat
    );
  });
}

/** 핀들을 클러스터와 낱개로 나눈다. 입력 순서·결과 id는 항상 같다. */
export function clusterPins(points: PinPoint[], options: ClusterOptions): ClusterResult {
  const minDelta = options.minDelta ?? CLUSTER_MIN_DELTA;
  if (!(options.latitudeDelta > minDelta)) {
    return { clusters: [], singles: [...points] };
  }

  const cellPx = options.cellPx ?? CLUSTER_CELL_PX;
  const view =
    options.screen &&
    options.screen.width > 0 &&
    options.screen.height > 0 &&
    options.longitudeDelta &&
    options.longitudeDelta > 0
      ? { latitudeDelta: options.latitudeDelta, longitudeDelta: options.longitudeDelta, screen: options.screen }
      : null;
  const radius = view ? null : clusterRadiusMeters(options.latitudeDelta, options.radiusRatio);
  if (!view && (!radius || radius <= 0)) {
    return { clusters: [], singles: [...points] };
  }

  /** 같은 묶음에 넣어도 되는가(모든 멤버와 가까운가). */
  const close = (a: PinPoint, b: PinPoint): boolean => {
    if (view) {
      const px = pixelDistance(a, b, view);
      return px !== null && px <= cellPx;
    }
    return distanceMeters(a, b) <= (radius as number);
  };

  const groups: PinPoint[][] = [];
  const singles: PinPoint[] = [];
  for (const point of points) {
    if (options.focusId && point.id === options.focusId) {
      singles.push(point);
      continue;
    }
    const target = groups.find((group) => group.every((member) => close(member, point)));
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

/**
 * 지도 마커를 다시 그릴지 정하는 키(#33).
 *
 * 예전에는 `active`·`visited`·`folder_color`까지 키에 들어가 핀을 누를 때마다 모든 마커를
 * 새로 만들었다(스냅숏 재생성 → 깜빡임·느려짐). 이제는 **id·줌 단계·색에 영향을 주는 데이터**만
 * 키에 둔다. 선택(active)은 네이티브 마커 prop 으로만 바뀌므로 다시 만들지 않는다.
 */
export function pinMarkerKey(
  point: Pick<PinPoint, 'id'> & {
    mode?: string | null;
    visited?: boolean | null;
    status?: string | null;
    folderColor?: string | null;
  },
): string {
  const variant = point.visited ? 'visited' : point.status ?? 'before';
  return `${point.id}|${point.mode ?? 'dot'}|${variant}|${point.folderColor ?? ''}`;
}
