import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * 2026-12-17 서우 님 요청 회귀 검사.
 *
 * "조잡한 작은 폭죽 효과는 필요 없고, 손끝에 착 감기는 조작감(탄성·햅틱·부드러운 모션)과
 *  전체적으로 감각적이고 세련되고 고급스럽고 쓸 때 맛이 있는 한 단계 업그레이드된 버전"
 *
 * 그래서 이 파일은 **장식은 없고 손맛은 앱 전체에 있다**는 것만 확인한다.
 * - 폭죽·파티클 같은 떠다니는 장식이 없다.
 * - 누르는 반응은 공통 스프링 부품(PressableScale)을 거치고, 요소 크기에 맞는 세기를 쓴다.
 * - 하단 탭·필터 칩·방문/별점·카드·하단 바가 같은 부품을 쓴다(화면마다 따로 만들지 않는다).
 * - 시트는 스프링으로 앉고, 손끝 진동은 한 표에서 고른다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const read = (relative: string) => readFileSync(path.join(SRC, relative), 'utf8');

test('장식(폭죽) 없이 손맛 부품만 있다', () => {
  assert.equal(existsSync(path.join(SRC, 'components', 'Confetti.tsx')), false);
  const feedback = read('utils/feedback.ts');
  assert.equal(/confetti/i.test(feedback), false, '피드백 계획에 폭죽이 남아 있다');
  for (const file of ['components/PressableScale.tsx', 'components/StatePill.tsx', 'components/StarRating.tsx', 'components/TabIconBounce.tsx']) {
    assert.ok(existsSync(path.join(SRC, file)), `${file} 이 없다`);
  }
});

test('누르는 반응은 스프링으로 돌아오고, 요소 크기에 맞춰 덜/더 줄어든다', () => {
  const pressable = read('components/PressableScale.tsx');
  assert.match(pressable, /spring\.press/);
  assert.match(pressable, /type PressIntensity/);
  assert.match(pressable, /intensity = 'button'/);
  const tokens = read('theme/tokens.ts');
  assert.match(tokens, /export const pressScale = \{[\s\S]{0,120}chip: 0\.955,[\s\S]{0,80}button: 0\.97,[\s\S]{0,80}card: 0\.985,/);
});

test('하단 탭은 켜질 때 알약이 차오르고 아이콘이 톡 튄다', () => {
  const app = readFileSync(path.join(SRC, '..', 'App.tsx'), 'utf8');
  assert.match(app, /<TabIconBounce active=\{on\}/);
  assert.equal(/styles\.tabIconOn/.test(app), false, '예전 즉시 반전 스타일이 남아 있다');
  const bounce = read('components/TabIconBounce.tsx');
  assert.match(bounce, /spring\.bounce/);
  assert.match(bounce, /opacity: pill/);
});

test('필터 칩·방문·별점은 색이 이어지고 작게 튀는 공통 부품을 쓴다', () => {
  const pill = read('components/StatePill.tsx');
  assert.match(pill, /progress\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[palette\.offFace, palette\.onFace\] \}\)/);
  assert.match(pill, /spring\.bounce/);
  assert.match(pill, /hapticLight\(hapticKind\)/);

  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /<StatePill/, '지도 필터 칩이 공통 칩을 쓰지 않는다');
  assert.equal(/chipPill/.test(home), false, '칩 면을 화면에서 따로 칠하고 있다');

  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /<StatePill[\s\S]{0,200}tone="mint"/);
  assert.match(detail, /<StatePill[\s\S]{0,200}tone="honey"/);
  assert.match(detail, /<StarRating/);
  assert.equal(/statusChipOn|verdictChipOn/.test(detail), false, '켜짐 색을 화면에서 따로 칠하고 있다');
});

test('시트는 스프링으로 앉고, 닫힘은 지금처럼 역재생한다', () => {
  const hook = read('hooks/useSheetAnimation.ts');
  assert.match(hook, /Animated\.spring\(progress, \{[\s\S]{0,120}spring\.sheet/);
  assert.match(hook, /motion\.sheetClose/);
});

test('손끝 진동은 한 표에서 고르고, 되돌릴 수 없는 일은 경고로 알린다', () => {
  const haptics = read('services/haptics.ts');
  for (const kind of ['tap', 'soft', 'select', 'medium', 'rigid', 'success', 'warning', 'error']) {
    assert.match(haptics, new RegExp(`${kind}: \\{ via:`), `${kind} 종류가 없다`);
  }
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /hapticKind="warning"/, '삭제 버튼이 경고 진동을 주지 않는다');
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /hapticLight\('warning'\)/);
});

test('지도 위에 떠 있는 면은 한 가지 얕은 그늘(floatSoft)로 통일한다', () => {
  const tokens = read('theme/tokens.ts');
  assert.match(tokens, /floatSoft: \{[\s\S]{0,220}shadowRadius: 16/);
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /searchGlass: \{ borderRadius: radius\.md, \.\.\.shadow\.floatSoft \}/);
  // 2026-12-19: 지도 위 '이 지역 다시 찾기' 알약(areaPill)은 제거됐다.
  assert.doesNotMatch(home, /areaPill/);
});

test('새 지도를 직접 담은 성공 결과만 그 장소 카드에 손맛을 준다', () => {
  const home = read('screens/HomeScreen.tsx');
  const flow = home.slice(home.indexOf('const saveSymbol ='), home.indexOf('  useEffect(() => {\n    if (hasPreview)'));
  assert.match(flow, /if \(activeSymbol\.current === symbolTap\) \{[\s\S]*if \(mode === 'folder'\) onOpenPlaceFolders\(place\);[\s\S]*if \(!duplicate && place\.has_coords\) setJustSavedMapPin\(place\.id\);/);
  assert.equal((home.match(/setJustSavedMapPin\(place\.id\)/g) ?? []).length, 1);
  assert.match(home, /justSaved=\{justSavedMapPin === savedPreview\.id\}/);
});

test('저장 확인 모션을 줄여도 성공 문구는 남고, 기본 모션은 한 번만 움직인다', () => {
  const compiled = ts.transpileModule(read('components/SavePinFeedback.tsx'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  }).outputText;
  for (const animated of [true, false]) {
    let starts = 0;
    let stops = 0;
    const targets: number[] = [];
    const stopsOnUnmount: Array<() => void> = [];
    const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
    const mocks: Record<string, unknown> = {
      'react/jsx-runtime': { jsx, jsxs: jsx },
      react: { useRef: (current: unknown) => ({ current }), useEffect: (fn: () => (() => void) | void) => {
        const cancel = fn();
        if (cancel) stopsOnUnmount.push(cancel);
      } },
      'react-native': { View: 'View', StyleSheet: { create: (s: unknown) => s },
        Easing: { in: () => undefined, out: () => undefined, quad: 0 },
        Animated: { View: 'AnimatedView', Value: class { setValue() {} }, sequence: () => ({
          start: () => { starts += 1; }, stop: () => { stops += 1; },
        }), timing: (_value: unknown, options: { toValue: number }) => targets.push(options.toValue) },
      },
      '@expo/vector-icons': { Ionicons: 'Icon' },
      '../hooks/useMotionSettings': { useMotionSettings: () => ({ animated }) },
      '../hooks/useTheme': { useThemeColors: () => ({}) },
      '../theme': { radius: {}, spacing: {}, typography: {} },
      './AppText': { AppText: 'Text' },
    };
    const exports = {} as { SavePinFeedback: () => { props: { children: Array<{ props: { children?: string } }> } } };
    new Function('exports', 'require', compiled)(exports, (key: string) => {
      assert.ok(key in mocks, key);
      return mocks[key];
    });
    const result = exports.SavePinFeedback();
    assert.equal(result.props.children[1]?.props.children, '지도에 담았어요');
    assert.deepEqual(targets, animated ? [2, 0] : []);
    assert.equal(starts, animated ? 1 : 0);
    stopsOnUnmount.forEach((cancel) => cancel());
    assert.equal(stops, animated ? 1 : 0);
  }
});
