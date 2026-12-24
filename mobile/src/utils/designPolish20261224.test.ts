import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2026-12-24 아침 점검 보고서의 안전한 디자인·문구 Top 5 회귀 검사.
 *
 * - Top 1: 컴포넌트도 raw RN Text 대신 AppText(상한 있는 글자)를 쓴다.
 * - Top 2: 44pt 미달 터치 영역 2곳과 PressableScale 손가락 여유.
 * - Top 3: 모서리는 borderCurve: 'continuous'.
 * - Top 4: sparkles 배지·"AI 핵심 요약" 라벨 제거.
 * - Top 5: 을(를) 자리표시자·em dash 정리, 파티 빈 상태 한 줄 안내.
 * - #177: 사진첩 권한 문구가 실제 저장·공유 동작과 맞는다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = path.join(SRC, '..');
const read = (relative: string) => readFileSync(path.join(SRC, relative), 'utf8');

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...tsxFiles(full));
    else if (name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

test('Top 1: 컴포넌트·화면은 react-native Text 를 직접 import 하지 않고 AppText 를 쓴다', () => {
  const rawImport = /import\s*\{[^}]*\bText\b[^}]*\}\s*from\s*'react-native'/;
  const offenders: string[] = [];
  for (const file of tsxFiles(SRC)) {
    if (file.endsWith(path.join('components', 'AppText.tsx'))) continue;
    if (rawImport.test(readFileSync(file, 'utf8'))) offenders.push(path.relative(SRC, file));
  }
  assert.deepEqual(offenders, [], 'react-native Text 를 직접 쓰는 파일이 남아 있다');
});

test('Top 2: 44pt 미달 터치 영역(ErrorNotice 다시 시도·SharedPlaceScreen 뒤로가기)을 보강하고 PressableScale 에 손가락 여유를 둔다', () => {
  const notice = read('components/ErrorNotice.tsx');
  assert.match(notice, /retry: \{[^}]*minHeight: 44/);
  assert.match(notice, /retry: \{[^}]*justifyContent: 'center'/);

  const shared = read('screens/SharedPlaceScreen.tsx');
  assert.match(shared, /accessibilityLabel="닫기"[\s\S]{0,80}hitSlop=\{6\}/);

  const pressable = read('components/PressableScale.tsx');
  assert.match(pressable, /DEFAULT_PRESS_RETENTION/);
  assert.match(pressable, /pressRetentionOffset=\{pressRetentionOffset \?\? DEFAULT_PRESS_RETENTION\}/);

  // AI 요약 카드의 "메모로 저장"도 보이는 높이를 44로 올린다.
  const summary = read('components/AISummaryCard.tsx');
  assert.match(summary, /noteButton: \{[\s\S]{0,400}minHeight: 44/);
});

test("Top 3: borderRadius 가 있는 모든 스타일 줄에 borderCurve: 'continuous' 가 함께 있다", () => {
  const missing: string[] = [];
  for (const file of tsxFiles(SRC)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (line.includes('borderRadius:') && !line.includes("borderCurve: 'continuous'")) {
        missing.push(`${path.relative(SRC, file)}:${index + 1}`);
      }
    });
  }
  assert.deepEqual(missing, [], 'borderCurve 가 빠진 모서리가 있다');
});

test('Top 4: sparkles 배지와 "AI 핵심 요약" 라벨을 걷어 내고 사용자 가치 중심 라벨을 쓴다', () => {
  const summary = read('components/AISummaryCard.tsx');
  assert.equal(/sparkles/.test(summary), false, 'sparkles 아이콘이 남아 있다');
  assert.match(summary, /<PeanutMark \/>/);
  const helper = read('utils/aiSummary.ts');
  assert.match(helper, /export const AI_SUMMARY_LABEL = '한눈에 요약';/);
  assert.equal(/sparkles/.test(helper), false, '요약 불릿에 sparkles 아이콘이 남아 있다');
});

test('Top 5: 을(를) 자리표시자·em dash 를 걷어 내고 파티 빈 상태에 안내 한 줄을 둔다', () => {
  for (const file of ['utils/userCopy.ts', 'screens/PlaceDetailScreen.tsx']) {
    assert.equal(read(file).includes('을(를)'), false, `${file}: 을(를) 이 남아 있다`);
  }
  assert.match(read('screens/PlaceDetailScreen.tsx'), /withObjectParticle\(place\.name\)/);

  const share = read('screens/ShareConfirmScreen.tsx');
  assert.equal(share.includes('개 — 세부 정보에서'), false, 'em dash 가 남아 있다');
  assert.match(share, /외 \{shownWarnings\.length - 2\}개는 세부 정보에서 모두 볼 수 있어요\./);

  const party = read('screens/PartyListScreen.tsx');
  assert.match(party, /<Text style=\{styles\.emptyBody\}>만들거나 초대 코드로 참여해 보세요<\/Text>/);
});

test('#177: 사진첩 권한 문구가 서버 저장·공유 범위를 알린다', () => {
  const config = readFileSync(path.join(MOBILE, 'app.config.ts'), 'utf8');
  assert.equal(config.includes('사진은 내 지도에만 저장돼요'), false, '예전 문구가 남아 있다');
  assert.match(config, /photosPermission: '[^']*서버에 저장되고[^']*함께 보여요[^']*'/);
});
