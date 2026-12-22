import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2026-12-13 `0.2.0 (1215)` 동선 화면 실기기 제보(스크린숏 IMG_9815) 회귀 검사.
 *
 * 고친 자리 세 곳이 예전 코드로 돌아가지 않게 소스 구조로 잠근다.
 * 1) 타임라인 가게 이름·카테고리가 0px 로 찌그러짐 — PressableScale 은 `style` 을 **안쪽**
 *    Animated.View 에 넣고 `containerStyle` 을 바깥 Pressable 에 넣는다. 폭을 정하는 `flex: 1`
 *    을 `style` 에만 주면 바깥 래퍼가 글자 폭만큼 줄어 내용이 사라진다.
 * 2) 하단 `가게 추가`/`최적 순서` 가 왼쪽만 차지 — 같은 원인.
 * 3) 지도 번호 핀에 숫자가 안 보임 — iOS 네이버 지도 SDK 는 마커 자식 View 를 삽입 순간
 *    한 번만 캡처해 아이콘으로 쓰는데, 그 캡처에서 원만 남고 숫자 글자가 빠졌다(IMG_9815).
 *    숫자는 View 의 Text 가 아니라 구워 넣은 PNG(`image` prop)로 그린다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

/** `<PressableScale ...>` 여는 태그의 속성 문자열만 뽑는다. */
function pressableScaleTags(source: string): string[] {
  const tags: string[] = [];
  const start = /<PressableScale\b/g;
  let match: RegExpExecArray | null;
  while ((match = start.exec(source)) !== null) {
    let depth = 0;
    let index = start.lastIndex;
    for (; index < source.length; index += 1) {
      const char = source[index];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
    }
    tags.push(source.slice(start.lastIndex, index));
  }
  return tags;
}

/** 같은 파일 안에서 `name: { ... }` 스타일 정의 본문. */
function styleBody(source: string, name: string): string {
  const pattern = new RegExp(`\\n\\s+${name}: \\{([^}]*)`);
  return pattern.exec(source)?.[1] ?? '';
}

test('폭을 정하는 flex:1 은 PressableScale 의 containerStyle 로만 준다', () => {
  const offenders: string[] = [];
  const walk = (relative: string) => {
    const source = read(relative);
    for (const tag of pressableScaleTags(source)) {
      if (tag.includes('containerStyle')) continue;
      const style = /style=\{(\[[^\]]*\]|styles\.\w+)\}/s.exec(tag)?.[1];
      if (!style) continue;
      for (const name of style.match(/styles\.(\w+)/g)?.map((token) => token.slice('styles.'.length)) ?? []) {
        if (styleBody(source, name).includes('flex: 1')) offenders.push(`${relative} → ${name}`);
      }
    }
  };
  for (const file of [
    'components/RouteTimeline.tsx',
    'components/SelectionBar.tsx',
    'components/AppDialog.tsx',
    'screens/RouteScreen.tsx',
    'screens/AccountScreen.tsx',
    'screens/HomeScreen.tsx',
    'screens/PlaceDetailScreen.tsx',
  ]) {
    walk(file);
  }
  assert.deepEqual(offenders, [], '바깥 래퍼가 줄어들어 내용이 찌그러진다');
});

test('타임라인: 카드 몸통이 남은 폭을 다 쓰고, 편집 버튼은 오른쪽에 모인다', () => {
  const timeline = read('components/RouteTimeline.tsx');
  assert.match(timeline, /containerStyle=\{styles\.bodyContainer\}/, '몸통 Pressable 에 폭을 주지 않으면 이름이 사라진다');
  assert.match(timeline, /bodyContainer: \{ flex: 1, minWidth: 0 \}/);
  assert.match(timeline, /body: \{ flex: 1, flexDirection: 'row'/, '안쪽 행도 폭을 채워야 사진·글자가 한 줄에 선다');
  // 이름·카테고리는 한 줄 말줄임으로 남는다.
  assert.match(timeline, /<Text style=\{styles\.name\} numberOfLines=\{1\}>/);
  assert.match(timeline, /styles\.meta\} numberOfLines=\{1\}/);
});

test('하단 버튼: 가게 추가·최적 순서·이동 시작이 1:1:1 로 꽉 찬다', () => {
  const screen = read('screens/RouteScreen.tsx');
  const slots = screen.match(/containerStyle=\{styles\.footerSlot\}/g) ?? [];
  assert.equal(slots.length, 3, '세 버튼 모두 containerStyle 이 필요하다');
  assert.match(screen, /footerSlot: \{ flex: 1 \}/);
  assert.match(screen, /<Text style=\{styles\.footerPrimaryText\}>이동 시작<\/Text>/);
});

test('상단 머리: 뒤로·제목을 한 알약에 묶고, 곳 수는 오른쪽에 크게', () => {
  const screen = read('screens/RouteScreen.tsx');
  assert.match(screen, /headerPill: \{\s*flex: 1,/, '제목 알약이 남은 폭을 차지해 곳 수를 오른쪽 끝으로 보낸다');
  assert.match(screen, /headerText: \{ flex: 1, minWidth: 0 \}/, '제목·부제가 알약 안에서 남은 폭을 쓴다');
  // 2026-12-22 패스 7: 카운트 알약을 걷어 내고 조용한 평문 muted 숫자로.
  assert.match(screen, /headerCount: \{[\s\S]{0,120}fontSize: 13,[\s\S]{0,120}color: colors\.inkSoft/);
  assert.equal(/headerCount: \{[\s\S]{0,200}backgroundColor/.test(screen), false, '카운트 알약 배경이 남아 있다');
});

test('하단 시트는 화면 높이의 0.56(최대 480)까지 열려 3곳이 스크롤 없이 보인다', () => {
  const screen = read('screens/RouteScreen.tsx');
  assert.match(screen, /const sheetMax = Math\.round\(Math\.min\(480, height \* 0\.56\)\);/);
});

test('지도 번호 핀은 자식 View 대신 숫자를 구운 PNG 를 image 로 넘긴다', () => {
  const map = read('components/PlaceMap.tsx');
  const from = map.indexOf('function RouteBadgeInner');
  const to = map.indexOf('const RouteBadge = memo');
  const badge = from >= 0 && to > from ? map.slice(from, to) : '';
  assert.ok(badge, 'RouteBadgeInner 를 찾지 못했다');
  assert.doesNotMatch(badge, /<Text/, '마커 자식 View 의 Text 는 iOS 캡처에서 사라진다');
  assert.doesNotMatch(badge, /<View/, '마커 자식 View 자체를 쓰지 않는다');
  assert.match(badge, /image=\{badge\}/, 'SDK 가 그림을 아이콘으로 그려야 숫자가 남는다');
  assert.match(map, /const ROUTE_BADGES: readonly number\[\] = \[/);
  assert.equal((map.match(/route-badge\/badge-\d\.png/g) ?? []).length, 6);
  assert.equal((map.match(/route-badge\/badge-active-\d\.png/g) ?? []).length, 6);
});

test('번호 배지 PNG 12장이 3x 크기로 들어 있다', () => {
  for (let number = 1; number <= 6; number += 1) {
    for (const name of [`badge-${number}.png`, `badge-active-${number}.png`]) {
      const file = path.join(MOBILE, 'assets', 'route-badge', name);
      const bytes = readFileSync(file);
      assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', `${name} 이 PNG 가 아니다`);
      // IHDR 폭·높이(36pt × 3x = 108px).
      assert.equal(bytes.readUInt32BE(16), 108, `${name} 폭`);
      assert.equal(bytes.readUInt32BE(20), 108, `${name} 높이`);
      assert.ok(statSync(file).size < 20_000, `${name} 이 너무 크다`);
    }
  }
});
