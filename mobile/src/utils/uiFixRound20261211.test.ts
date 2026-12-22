import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { colors as light, opacity, withAlpha } from '../theme/tokens';
import { darkColors } from '../theme/dark';
import { FOLDER_COLOR_VALUES } from '../theme/folderColors';
import { DARK_IMAGE_PLACEHOLDER_TINTS, IMAGE_PLACEHOLDER_TINTS, placeholderTint } from './imagePlaceholder';

/**
 * 2026-12-11 색감·테마 전수 점검(A-1~C-5) 수정 회귀 검사.
 *
 * 눈으로 볼 수 없는 환경이라, 계산할 수 있는 것은 계산으로(대비·알파·색 단계),
 * 화면 배치는 소스 구조로 잠근다. 고친 자리가 예전 코드로 돌아가지 않게 하는 것이 목적이다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

function hex(value: string): [number, number, number] {
  const raw = value.replace('#', '');
  return [0, 2, 4].map((offset) => Number.parseInt(raw.slice(offset, offset + 2), 16)) as [number, number, number];
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const high = Math.max(luminance(hex(a)), luminance(hex(b)));
  const low = Math.min(luminance(hex(a)), luminance(hex(b)));
  return (high + 0.05) / (low + 0.05);
}

/** `over` 위에 `tint` 를 `alpha` 만큼 얹은 합성색. */
function mix(over: [number, number, number], tint: [number, number, number], alpha: number): string {
  const [r, g, b] = over.map((channel, index) => Math.round(channel * (1 - alpha) + (tint[index] ?? 0) * alpha)) as [number, number, number];
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

test('A-1: 앱 기본은 밝게이고, 네이티브 레이어까지 같은 밝기로 맞춘다', () => {
  const config = readFileSync(path.join(MOBILE, 'app.config.ts'), 'utf8');
  assert.match(config, /userInterfaceStyle: 'light'/, '기본 밝기가 light 가 아니면 폰 다크 모드에서 네이티브만 까매진다');
  assert.match(config, /backgroundColor: '#FFFFFF'/, '루트 윈도 바탕색이 없다');
  const hook = read('hooks/useTheme.tsx');
  assert.match(hook, /Appearance\.setColorScheme\(mode === 'system' \? 'auto' : mode\)/);
  assert.match(hook, /SystemUI\.setBackgroundColorAsync/);
  // '자동'은 강제값을 지워 기기 설정을 따른다.
  assert.match(hook, /'auto'/);
});

test('A-3: 앱 톤 밖 시스템 알림창(Alert.alert)을 쓰지 않는다', () => {
  for (const file of ['components/SharePlaceSheet.tsx', 'screens/SharedMapScreen.tsx', 'screens/PlaceDetailScreen.tsx']) {
    const text = read(file);
    assert.equal(/Alert\.alert\(/.test(text), false, `${file}: Alert.alert 가 남아 있다`);
  }
  const app = readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8');
  assert.equal(/Alert\.alert\(/.test(app), false, 'App.tsx: Alert.alert 가 남아 있다');
  // 성공 안내는 스낵바로.
  assert.match(app, /showToast\(linkMessage\(result\.linked\)/);
});

test('A-5: 밤 테마에서 지도·폴더 타일·사진 자리표시자가 밝게 남지 않는다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /isNightModeEnabled=\{scheme === 'dark'\}/);
  assert.equal(map.includes('#4E5968'), false, '지도 안내 글자에 하드코딩 색이 남아 있다');
  const board = read('components/FolderBoard.tsx');
  assert.match(board, /placeholderWash: \{[^}]*backgroundColor: colors\.bg/);
  // 2026-12-22 언슬롭 1차: 이모지 배지를 걷어 내고 라인 아이콘만 남긴다.
  assert.equal(/emojiBadge|placeholderEmoji/.test(board), false, '이모지 배지가 남아 있다');
  // 밤 자리표시자는 모두 어두운 팔레트이고, 밤에도 낮 색이 섞이지 않는다.
  assert.equal(DARK_IMAGE_PLACEHOLDER_TINTS.length, IMAGE_PLACEHOLDER_TINTS.length);
  for (const tint of DARK_IMAGE_PLACEHOLDER_TINTS) {
    assert.ok(luminance(hex(tint)) < 0.05, `${tint} 이 밤 화면에서 밝다`);
  }
  assert.equal(placeholderTint('ph_abc123', 'dark'), placeholderTint('ph_abc123', 'dark'));
  assert.ok(DARK_IMAGE_PLACEHOLDER_TINTS.includes(placeholderTint('ph_abc123', 'dark') as (typeof DARK_IMAGE_PLACEHOLDER_TINTS)[number]));
  assert.equal(placeholderTint(null, 'dark'), DARK_IMAGE_PLACEHOLDER_TINTS[0]);
});

test('B-1: 사진 없는 카드 이름은 잉크 글자로, 밝은/어두운 바탕 모두에서 읽힌다', () => {
  const hero = read('components/PlaceHero.tsx');
  assert.match(hero, /HeroOverlayToneContext\.Provider value="wash"/);
  assert.match(hero, /nameOnWash: \{ color: colors\.ink/);
  assert.match(hero, /chipTextOnWash: \{ color: colors\.ink \}/);
  // 폴더 색 15% 바탕 + 아래 워시(40%) 위에서도 4.5:1 을 넘는다.
  const folder = FOLDER_COLOR_VALUES.peanut;
  for (const palette of [light, darkColors]) {
    const base = mix(hex(palette.bg), hex(folder), 0.15);
    const washed = mix(hex(base), hex(palette.bg), 0.4);
    const ratio = contrast(palette.ink, washed);
    assert.ok(ratio >= 4.5, `잉크 글자 대비 ${ratio.toFixed(2)}:1 (${palette.bg}) — 흰 글자 시절 1.4~1.7:1`);
  }
});

test('B-2·B-3: 별점·아이콘은 브랜드 앰버, 글자는 진한 허니를 유지한다', () => {
  assert.match(read('components/PlaceCard.tsx'), /name="star" size=\{16\} color=\{colors\.accent\}/);
  // 2026-12-17 별점은 공통 StarRating 이 그린다(채운 별만 아이콘 앰버).
  assert.match(read('components/StarRating.tsx'), /color=\{filled \? filledColor : emptyColor\}/);
  assert.match(read('components/StarRating.tsx'), /filledColor=\{colors\.accent\}/);
  assert.match(read('screens/PlaceDetailScreen.tsx'), /<StarRating/);
  // 글자용 강조는 그대로 진한 허니(흰 바탕 4.5:1 이상).
  assert.ok(contrast(light.accent, light.surface) >= 4.5);
  // 2026-12-22 언슬롭 1차: 아이콘 강조도 단일 accent 로 모으고, 브랜드 채움 앰버는 peanut 하나만 남긴다.
  assert.equal(light.accent, '#8A5300');
  assert.equal(light.peanut, '#F5A623');
  assert.equal(darkColors.accent, '#FFC65C');
  assert.equal('accentIcon' in light, false, '중복 accentIcon 토큰이 남아 있다');
});

test('B-4·B-5: 카드 면과 눌린 면이 한 단계 다르고, 죽은 surfaces 토큰이 없다', () => {
  assert.notEqual(light.card, light.surfaceMuted);
  assert.notEqual(darkColors.card, darkColors.surfaceMuted);
  // 카드보다 눌린 면이 한 단계 가라앉는다(낮).
  assert.ok(luminance(hex(light.card)) - luminance(hex(light.surfaceMuted)) > 0.01);
  const tokens = readFileSync(path.join(SRC, 'theme', 'tokens.ts'), 'utf8');
  assert.equal(/export const surfaces\s*=/.test(tokens), false, '쓰지 않는 surfaces 토큰이 남아 있다');
  // 중복이던 peanutDeep 은 accent 로 합쳤다.
  assert.equal(/peanutDeep/.test(tokens), false);
  assert.equal(/peanutDeep/.test(read('theme/dark.ts')), false);
});

test('C-1·C-2: 공유 지도 입력칸이 카드와 구분되고, 사진 보기에 밝은 상태 표시줄이 있다', () => {
  assert.match(read('screens/ShareMapScreen.tsx'), /input: \{[\s\S]{0,400}backgroundColor: colors\.surface/);
  const viewer = read('components/PhotoViewer.tsx');
  assert.match(viewer, /import \{ StatusBar \} from 'expo-status-bar'/);
  assert.match(viewer, /<StatusBar style="light" \/>/);
});

test('C-3: 딤은 overlay 하나, 비활성 투명도는 opacity.disabled 하나', () => {
  assert.equal(light.overlay, 'rgba(31, 27, 22, 0.32)');
  assert.equal(opacity.disabled, 0.45);
  // 화면마다 다른 딤 농도를 직접 쓰지 않는다.
  for (const file of ['components/SortSheet.tsx', 'components/BulkFolderSheet.tsx', 'components/AppDialog.tsx', 'components/SharePlaceSheet.tsx']) {
    assert.equal(/rgba\(17, *20, *24/.test(read(file)), false, `${file}: 딤 값이 하드코딩돼 있다`);
    assert.equal(/rgba\(31, *27, *22/.test(read(file)), false, `${file}: 딤 값이 하드코딩돼 있다`);
  }
  for (const file of ['components/Button.tsx', 'components/SelectionBar.tsx', 'components/TagEditor.tsx', 'screens/LoginScreen.tsx']) {
    assert.match(read(file), /opacity\.disabled/, `${file}: 비활성 투명도가 토큰이 아니다`);
  }
});

test('C-4·C-5: 사진 스크림은 촘촘하고, 스플래시 주석이 실제 색과 맞는다', () => {
  const hero = read('components/PlaceHero.tsx');
  assert.match(hero, /const bands = 36;/);
  const config = readFileSync(path.join(MOBILE, 'app.config.ts'), 'utf8');
  const splash = /backgroundColor: '(#[0-9A-F]{6})'/.exec(config.split("'expo-splash-screen'")[1] ?? '')?.[1];
  assert.ok(splash, '스플래시 바탕색을 찾지 못했다');
  assert.ok(readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8').includes(`흰 바탕 ${splash}`), '스플래시 주석이 실제 바탕색과 다르다');
});

test('withAlpha: 테마 바탕색을 그라데이션 띠의 rgba 로 바꾼다', () => {
  assert.equal(withAlpha('#0E1116', 0.5), 'rgba(14, 17, 22, 0.5)');
  assert.equal(withAlpha('#FFFFFF', 0), 'rgba(255, 255, 255, 0)');
  assert.equal(withAlpha('not-a-color', 0.4), 'not-a-color');
});
