import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

import { GUIDE_INTRO, GUIDE_STEPS, guideShareHint } from './guide';

test('사용법은 공유 → 위치 확인 → 수동 저장 순서다', () => {
  assert.equal(GUIDE_STEPS.length, 3);
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.key),
    ['share', 'confirm', 'save'],
  );
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.title),
    ['공유에서 땅콩 선택', '가게와 주소 확인', '내 지도에 저장'],
  );
});

test('각 단계는 제목과 한 줄 설명을 함께 갖고, 구분 키가 겹치지 않는다', () => {
  for (const step of GUIDE_STEPS) {
    assert.ok(step.title.trim().length > 0);
    assert.ok(step.body.trim().length > 0);
    assert.ok(step.body.length <= 60, `${step.key}: 설명이 한 줄을 넘는다`);
  }
  assert.equal(new Set(GUIDE_STEPS.map((step) => step.key)).size, GUIDE_STEPS.length);
});

test('공유 메뉴 안내는 플랫폼 말을 쓴다', () => {
  assert.match(guideShareHint('ios'), /더 보기/);
  assert.match(guideShareHint('android'), /전체 앱/);
});

// 실제 화면 함수에만 RN 호스트와 버튼을 가볍게 대입한다. 레이아웃의 실기기 측정은 별도다.
type GuideNode = { type: string; props: Record<string, unknown> };
type ExitProps = {
  visible: boolean;
  firstRun: boolean;
  onExit: (reason: string) => void;
  onClose: () => void;
  onTryLink: () => void;
};
const compiled = ts.transpileModule(
  readFileSync(new URL('../components/OnboardingGuide.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } },
).outputText;

function renderGuide({
  firstRun = true, visible = true, platform = 'ios',
}: { firstRun?: boolean; visible?: boolean; platform?: string } = {}) {
  const events: string[] = [];
  let back: (() => void) | undefined;
  const jsx = (type: string, props: Record<string, unknown>): GuideNode => ({ type, props });
  const stubs = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: { useMemo: (get: () => unknown) => get() },
    'react-native': {
      Platform: { OS: platform }, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 44, bottom: 34 }) },
    '../hooks/useAndroidBack': { useAndroidBack: (fn: () => void, enabled: boolean) => { if (enabled) back = fn; } },
    '../hooks/useTheme': { useThemeColors: () => ({}) },
    '../theme': {
      layout: { contentMaxWidth: 520 }, radius: {}, spacing: {}, touchSize: 44,
      typography: { body: {}, title: {}, small: {} },
    },
    '../utils/guide': { GUIDE_INTRO, GUIDE_STEPS, guideShareHint },
    './Button': { Button: 'Button' },
    './PressableScale': { PressableScale: 'PressableScale' },
  };
  const exports = {} as { OnboardingGuide: (props: ExitProps) => GuideNode | null };
  const resolve = (key: keyof typeof stubs) => {
    assert.ok(key in stubs, `Unexpected import: ${key}`);
    return stubs[key];
  };
  new Function('exports', 'require', compiled)(exports, resolve);
  const tree = exports.OnboardingGuide({
    visible, firstRun, onExit: (why) => events.push(why),
    onClose: () => events.push('closed'), onTryLink: () => events.push('paste'),
  });
  return { tree, events, back };
}

function nodes(value: unknown): GuideNode[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (typeof value !== 'object' || value === null || !('props' in value)) return [];
  const node = value as GuideNode;
  return [node, ...nodes(node.props.children)];
}

function press(tree: GuideNode | null, label: string) {
  const action = nodes(tree).find(({ props }) => props.label === label || props.accessibilityLabel === label)?.props.onPress;
  assert.equal(typeof action, 'function', label);
  (action as () => void)();
}

test('첫 진입부터 3단계가 순서대로 읽히고 다음 없이 링크 입력이 열린다', () => {
  const { tree, events } = renderGuide();
  assert.ok(tree?.props.accessibilityViewIsModal);
  const all = nodes(tree);
  assert.deepEqual(
    all.filter(({ props }) => typeof props.accessibilityLabel === 'string' && /^\d단계/.test(props.accessibilityLabel))
      .map(({ props }) => props.accessibilityLabel),
    GUIDE_STEPS.map((step, index) => `${index + 1}단계. ${step.title}. ${step.body}`),
  );
  assert.equal(all.filter(({ type }) => type === 'ScrollView').length, 1);
  assert.ok(all.some(({ props }) => props.children === guideShareHint('ios')));
  assert.ok(!all.some(({ props }) => props.label === '다음' || props.pagingEnabled));
  press(tree, '링크 붙여넣기');
  assert.deepEqual(events, ['try_link', 'closed', 'paste']);
});

test('첫 진입 나중에 하기와 설정에서 닫기가 다른 기존 이유를 보존한다', () => {
  const first = renderGuide();
  press(first.tree, '나중에 하기');
  assert.deepEqual(first.events, ['later', 'closed']);
  const settings = renderGuide({ firstRun: false, platform: 'android' });
  assert.ok(nodes(settings.tree).some(({ props }) => props.children === guideShareHint('android')));
  press(settings.tree, '닫기');
  assert.deepEqual(settings.events, ['close', 'closed']);
});

test('접근성 닫기·뒤로가기와 숨긴 오버레이를 보존한다', () => {
  const escape = renderGuide();
  const onEscape = escape.tree?.props.onAccessibilityEscape;
  assert.equal(typeof onEscape, 'function');
  (onEscape as () => void)();
  assert.deepEqual(escape.events, ['close', 'closed']);
  const android = renderGuide({ platform: 'android' });
  assert.equal(typeof android.back, 'function');
  android.back?.();
  assert.deepEqual(android.events, ['close', 'closed']);
  const hidden = renderGuide({ visible: false });
  assert.equal(hidden.tree, null);
  assert.equal(hidden.back, undefined);
});
