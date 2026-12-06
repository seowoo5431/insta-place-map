import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { colors as light } from './tokens';
import { darkColors } from './dark';

/**
 * 야간(다크) 모드 대비 검사 — 2026-12-06 QA 에서 나온 "흰 글자/흰 면이 사라지는" 결함을 막는다.
 *
 * 1. 스타일 객체 하나 안에서 배경(`backgroundColor`)과 글자(`color`)를 함께 정한 경우,
 *    낮·밤 두 팔레트 모두에서 WCAG AA(4.5:1)를 넘는지 계산해 확인한다.
 * 2. 같은 객체가 아니라 **바탕 스타일 + 글자 스타일**로 나뉜 곳(Snackbar 처럼)은 아래 목록으로 고정한다.
 *    공통 해결책은 `colors.onPrimary`(반전 배경 위 글자)와 `colors.card`/`surface`(테마 면)이다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) out.push(full);
  }
  return out;
}

function hex(value: string | undefined): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec((value ?? '').trim());
  if (!match || !match[1]) return null;
  const raw = match[1];
  return [0, 2, 4].map((offset) => Number.parseInt(raw.slice(offset, offset + 2), 16)) as [number, number, number];
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const high = Math.max(luminance(a), luminance(b));
  const low = Math.min(luminance(a), luminance(b));
  return (high + 0.05) / (low + 0.05);
}

type Palette = Record<string, string>;

function resolve(value: string, palette: Palette): [number, number, number] | null {
  const token = /^\s*colors\.([A-Za-z]+)\s*$/.exec(value);
  if (token && token[1]) return hex(palette[token[1]]);
  const literal = /^\s*['"](#[0-9a-fA-F]{6})['"]\s*$/.exec(value);
  if (literal && literal[1]) return hex(literal[1]);
  return null;
}

/** `style: { backgroundColor: ..., color: ... }` 쌍만 정규식으로 훑는다(AST 없이도 충분한 규칙). */
function stylePairs(text: string): { name: string; bg: string; fg: string; line: number }[] {
  const pairs: { name: string; bg: string; fg: string; line: number }[] = [];
  const lines = text.split('\n');
  let currentName: string | null = null;
  let buffer: string[] = [];
  let startLine = 0;
  const flush = () => {
    if (!currentName) return;
    const block = buffer.join('\n');
    const bg = /backgroundColor:\s*([^,\n]+)/.exec(block)?.[1]?.trim();
    const fg = /(?:^|\s)color:\s*([^,\n]+)/.exec(block)?.[1]?.trim();
    if (bg && fg) pairs.push({ name: currentName, bg, fg, line: startLine });
    currentName = null;
    buffer = [];
  };
  lines.forEach((line, index) => {
    const start = /^\s{2}([A-Za-z0-9_]+):\s*\{\s*$/.exec(line);
    if (start && start[1]) {
      flush();
      currentName = start[1];
      startLine = index + 1;
      buffer = [line];
      return;
    }
    if (currentName) {
      buffer.push(line);
      if (/^\s{2}\},?\s*$/.test(line)) flush();
    }
  });
  flush();
  return pairs;
}

const problems: string[] = [];
for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  for (const pair of stylePairs(text)) {
    for (const [label, palette] of [['낮', light as Palette], ['밤', darkColors as Palette]] as const) {
      const bg = resolve(pair.bg, palette);
      const fg = resolve(pair.fg, palette);
      if (!bg || !fg) continue;
      const ratio = contrast(bg, fg);
      if (ratio < 4.5) {
        problems.push(`${path.relative(SRC, file)}:${pair.line} ${pair.name} (${label}) ${pair.bg}/${pair.fg} = ${ratio.toFixed(2)}`);
      }
    }
  }
}

test('스타일 안의 배경/글자 대비는 낮·밤 모두 WCAG AA(4.5:1)를 넘는다', () => {
  assert.deepEqual(problems, [], `대비가 낮은 스타일:\n${problems.join('\n')}`);
});

/** 한 스타일 객체 안에서 닫히지 않는(바탕 + 글자로 나뉜) 곳은 코드로 고정한다. */
const STRUCTURAL: [string, RegExp, string][] = [
  ['components/Snackbar.tsx', /text:\s*\{[^}]*color:\s*colors\.onPrimary/, '토스트 글자는 반전 바탕(ink) 위에서 onPrimary 를 쓴다'],
  ['components/Snackbar.tsx', /bar:\s*\{[\s\S]{0,400}backgroundColor:\s*colors\.ink/, '토스트 바탕은 ink (밤에는 밝아진다)'],
  ['screens/ShareMapScreen.tsx', /input:\s*\{[\s\S]{0,400}backgroundColor:\s*colors\.card/, '입력창 바탕은 테마 면(card)'],
  ['screens/ReminderSettingsScreen.tsx', /primaryText:\s*\{[^}]*color:\s*colors\.onPrimary/, 'primary 채움 위 글자는 onPrimary'],
  ['screens/SharedMapScreen.tsx', /emptyButtonText:\s*\{[^}]*color:\s*colors\.onPrimary/, 'primary 채움 위 글자는 onPrimary'],
  ['screens/SharedMapScreen.tsx', /ctaText:\s*\{[^}]*color:\s*colors\.onPrimary/, 'coralDark 채움 위 글자는 onPrimary'],
  ['screens/RoutePlannerScreen.tsx', /orderPinText:\s*\{[^}]*color:\s*colors\.onPrimary/, '동선 번호 핀 숫자는 onPrimary'],
  ['screens/HomeScreen.tsx', /galleryCountText:\s*\{[^}]*color:\s*colors\.onPrimary/, '사진 개수 배지 숫자는 onPrimary'],
  ['components/PlaceMap.tsx', /mapSetupText[\s\S]{0,120}color:\s*colors\.inkSoft/, '지도 안내문은 테마 보조 글자색'],
  ['components/CoordinatePreviewMap.tsx', /canvas:\s*\{[\s\S]{0,120}backgroundColor:\s*colors\.surfaceWarm/, '좌표 미리보기 바탕은 테마 면'],
  ['components/PhotoMemoField.tsx', /pendingBadge:\s*\{[\s\S]{0,400}backgroundColor:\s*colors\.surface/, '업로드 중 배지는 테마 면 위 글자'],
];

test('바탕과 글자가 다른 스타일로 나뉜 곳도 테마 토큰을 쓴다', () => {
  for (const [file, pattern, why] of STRUCTURAL) {
    const text = readFileSync(path.join(SRC, file), 'utf8');
    assert.match(text, pattern, `${file}: ${why}`);
  }
});

test('야간 팔레트의 onPrimary 는 반전 배경과 충분히 대비된다', () => {
  const ink = hex(darkColors.ink);
  const primary = hex(darkColors.primary);
  const coral = hex(darkColors.coralDark);
  const onPrimary = hex(darkColors.onPrimary);
  assert.ok(ink && primary && coral && onPrimary);
  for (const [label, background] of [['ink', ink], ['primary', primary], ['coralDark', coral]] as const) {
    const ratio = contrast(background, onPrimary);
    assert.ok(ratio >= 4.5, `${label} 위 onPrimary 대비 ${ratio.toFixed(2)}`);
  }
});
