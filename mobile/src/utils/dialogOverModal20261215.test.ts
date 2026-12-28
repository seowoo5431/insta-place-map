import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  activateOverlayHost,
  answerChoice,
  answerConfirm,
  createOverlayHostId,
  currentToast,
  deactivateOverlayHost,
  dismissToast,
  isModalOverlayOpen,
  isOverlayHostTop,
  requestInAppChoice,
  requestInAppConfirm,
  resetAppFeedback,
  showToast,
  subscribeChoice,
  subscribeConfirm,
  subscribeToast,
  type PendingConfirm,
} from '../services/appFeedback';

/**
 * 2026-12-15 iOS 실기기 신고 — `<Modal>` 위 확인 카드 무반응.
 *
 * TestFlight `0.2.0 (1219)` 에서 네이버 로그인 뒤 **설정 → 로그아웃 / 계정 삭제**를 눌러도
 * 아무 반응이 없었다. 설정 화면은 `<Modal>` 로 열리고, 확인 카드(`AppDialog`)는 App 루트에
 * **형제 `<Modal>`** 로 있었다. iOS 는 이미 떠 있는 Modal 위에 형제 Modal 을 present 하지
 * 못하므로 카드는 화면에 뜨지 않고, `requestInAppConfirm` 의 Promise 도 끝나지 않아 버튼이
 * 죽은 것처럼 보였다.
 *
 * 같은 종류의 위험은 확인 카드뿐 아니라 앱 전체에 있었다.
 * - `<Modal>` 위에서 부른 한 줄 안내(스낵바)는 모달 창 **뒤**로 가려졌다(공유 링크 폐기,
 *   사진 공유 결과, 폴더 담기 안내 등).
 * - 모달을 띄우는 컴포넌트 13곳이 각자 다른 방식으로 '닫힌 뒤 다음 화면' 을 기다렸다
 *   (`onDismiss`, 240ms·280ms 타이머).
 *
 * 고친 방식은 하나다 — 카드·안내를 그릴 수 있는 자리(**오버레이 호스트**)를 스택으로 두고,
 * 화면에 자리한 맨 위 호스트만 그린다. 모달 안에서는 그 모달의 마지막 자식인
 * `<AppDialogLayer />` 가 맨 위가 되어 **새 Modal 을 겹치지 않고** 모달 안 뷰로 그린다.
 * 그래서 새 모달을 만드는 컴포넌트는 반드시 레이어를 달아야 하고, 아래 첫 테스트가 그것을
 * 전수 검사한다(새 모달이 생겨도 같은 버그가 다시 나지 않게).
 */

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

/** `src` 아래 모든 tsx 를 훑어 `<Modal>` 을 만드는 파일을 찾는다. */
function modalFiles(): string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    for (const name of readdirSync(join(mobileRoot, relative))) {
      const next = `${relative}/${name}`;
      if (statSync(join(mobileRoot, next)).isDirectory()) {
        walk(next);
        continue;
      }
      if (!name.endsWith('.tsx')) continue;
      const source = readFileSync(join(mobileRoot, next), 'utf8');
      if (/<Modal[\s>]/.test(source)) found.push(next.slice('src/'.length));
    }
  };
  walk('src');
  return found.sort();
}

test('모달을 만드는 모든 화면이 오버레이 호스트(레이어)를 안에 둔다', () => {
  const files = modalFiles();
  // 설정·시트·사진 보기 등 모달 13곳(루트 카드 호스트 AppDialog 포함).
  assert.ok(files.length >= 13, `모달 파일을 찾지 못했다: ${files.join(', ')}`);
  const missing = files
    .filter((file) => file !== 'components/AppDialog.tsx') // 루트 호스트 자신은 Modal 을 직접 띄운다
    .filter((file) => !readFileSync(join(mobileRoot, 'src', file), 'utf8').includes('<AppDialogLayer'));
  assert.deepEqual(missing, [], '이 모달들 위에서는 확인 카드·안내가 모달 뒤로 가려진다');
  // App 루트의 로그인 모달(게스트 → 계정 이어가기)도 같은 규칙을 지킨다.
  const app = readFileSync(join(mobileRoot, 'App.tsx'), 'utf8');
  assert.match(app, /<AppDialogLayer \/>/);
});

test('신고 경로: 설정 모달 안에서 확인 카드가 뜨고, 루트 카드는 모달 뒤에서 물러난다', () => {
  const account = read('screens/AccountScreen.tsx');
  // 설정 화면은 Modal 이고, 마지막 자식이 레이어다(그래서 새 Modal 을 겹치지 않는다).
  assert.match(account, /<Modal visible=\{rendered\}/);
  assert.match(account, /\{rendered \? <AppDialogLayer \/> : null\}\s*<\/Modal>/);
  // 로그아웃·계정 삭제는 앱 안 카드로 묻는다(네이티브 Alert 아님).
  assert.match(account, /confirmAction\(\{\s*title: '로그아웃할까요\?'/);
  assert.match(account, /confirmAction\(\{\s*title: '계정 삭제'/);

  // 루트 카드 호스트는 '맨 위 호스트일 때만' Modal 을 띄운다(형제 Modal 겹침 금지).
  const dialog = read('components/AppDialog.tsx');
  assert.match(dialog, /export function AppDialog\(\)/);
  assert.match(dialog, /const visible = top && Boolean\(request \|\| choice\);/);
  assert.match(dialog, /<Modal\s+visible=\{visible\}/);

  // 레이어는 새 Modal 이 아니라 모달 안 뷰로 그린다.
  const layer = /export function AppDialogLayer\(\)[\s\S]*?\n}/.exec(dialog)?.[0] ?? '';
  assert.ok(layer, 'AppDialogLayer 를 찾지 못했다');
  assert.equal(/<Modal/.test(layer), false, '모달 안 레이어가 Modal 을 또 띄우면 iOS 에서 다시 무반응이 된다');
});

test('호스트 스택: 모달 레이어가 자리하면 루트가 물러나고, 닫히면 루트가 다시 맨 위가 된다', () => {
  resetAppFeedback();
  const root = createOverlayHostId();
  const modal = createOverlayHostId();

  activateOverlayHost(root);
  assert.equal(isOverlayHostTop(root), true);
  assert.equal(isModalOverlayOpen(), false, '모달이 없으면 루트 스낵바를 그린다');

  // 설정·위치 수정 같은 Modal 이 열린 순간.
  activateOverlayHost(modal);
  assert.equal(isOverlayHostTop(modal), true, '모달 안 레이어가 카드를 그려야 한다');
  assert.equal(isOverlayHostTop(root), false);
  assert.equal(isModalOverlayOpen(), true);

  // 모달이 닫히면 카드·안내는 루트가 이어 그린다(대기 중이던 요청도 사라지지 않는다).
  deactivateOverlayHost(modal);
  assert.equal(isOverlayHostTop(root), true);
  assert.equal(isModalOverlayOpen(), false);

  resetAppFeedback();
});

test('확인 요청은 호스트가 있으면 반드시 응답으로 끝난다(무반응 회귀 방지)', async () => {
  resetAppFeedback();
  const host: { pending: PendingConfirm | null } = { pending: null };
  const unsubscribe = subscribeConfirm((next) => {
    host.pending = next;
  });

  const answer = requestInAppConfirm({ title: '로그아웃할까요?', confirmLabel: '로그아웃' });
  assert.ok(answer, '호스트가 있는데도 카드 요청이 만들어지지 않았다');
  assert.ok(host.pending, '카드가 대기 상태로 남지 않았다');
  answerConfirm(true, host.pending.id);
  assert.equal(await answer, true);

  // 취소·바깥 탭도 같은 방식으로 끝난다.
  const second = requestInAppConfirm({ title: '계정 및 모든 데이터 삭제', confirmLabel: '삭제' });
  assert.ok(second);
  answerConfirm(false, host.pending.id);
  assert.equal(await second, false);

  unsubscribe();
  resetAppFeedback();
});

test('교체된 확인창의 늦은 승인과 취소는 새 요청에 전달되지 않는다', async (t) => {
  resetAppFeedback();
  t.after(resetAppFeedback);
  let id = -1;
  subscribeConfirm((card) => { if (card) id = card.id; });
  for (const stale of [true, false]) {
    const first = requestInAppConfirm({ title: 'A', confirmLabel: '확인' });
    const oldId = id;
    const second = requestInAppConfirm({ title: 'B', confirmLabel: '확인' });
    assert.equal(await first, false);
    answerConfirm(stale, oldId);
    answerConfirm(!stale, id);
    assert.equal(await second, !stale);
  }
});

test('선택창이 가린 확인창은 선택창이 닫힌 뒤에만 응답을 받는다', async (t) => {
  resetAppFeedback();
  t.after(resetAppFeedback);
  let confirmId = -1;
  let choiceId = -1;
  subscribeConfirm((card) => { if (card) confirmId = card.id; });
  subscribeChoice((card) => { if (card) choiceId = card.id; });
  const confirm = requestInAppConfirm({ title: 'A', confirmLabel: '확인' });
  const choice = requestInAppChoice({ title: 'B', options: [{ label: '선택' }] });
  answerConfirm(true, confirmId);
  answerChoice(-1, choiceId);
  answerConfirm(false, confirmId);
  assert.equal(await choice, -1);
  assert.equal(await confirm, false);
});

test('교체된 선택창의 늦은 선택과 닫기는 새 선택을 끝내지 않는다', async (t) => {
  resetAppFeedback();
  t.after(resetAppFeedback);
  let id = -1;
  subscribeChoice((card) => { if (card) id = card.id; });
  const options = [{ label: '첫째' }, { label: '둘째' }];
  for (const stale of [0, -1]) {
    const first = requestInAppChoice({ title: 'A', options });
    const oldId = id;
    const second = requestInAppChoice({ title: 'B', options });
    assert.equal(await first, -1);
    answerChoice(stale, oldId);
    answerChoice(1, id);
    assert.equal(await second, 1);
  }
});

test('한 줄 안내도 같은 호스트를 쓴다 — 모달이 떠 있으면 모달 안에서 그린다', () => {
  resetAppFeedback();
  const seen: string[] = [];
  const unsubscribe = subscribeToast((toast) => {
    if (toast) seen.push(toast.message);
  });
  showToast('공유 링크를 폐기했어요.', { tone: 'success', actionLabel: '되돌리기' });
  assert.equal(currentToast()?.message, '공유 링크를 폐기했어요.');
  assert.equal(currentToast()?.tone, 'success');
  assert.equal(seen.at(-1), '공유 링크를 폐기했어요.');
  dismissToast();
  assert.equal(currentToast(), null);
  unsubscribe();
  resetAppFeedback();

  // 모달 안 레이어가 같은 안내를 그린다.
  const dialog = read('components/AppDialog.tsx');
  assert.match(dialog, /<LayerSnackbar toast=\{toast\} \/>/);
  assert.match(dialog, /useHostToast\(\)/);

  // 루트 스낵바는 모달이 화면을 덮고 있을 때 그리지 않는다(창 뒤로 가려지므로).
  const app = readFileSync(join(mobileRoot, 'App.tsx'), 'utf8');
  assert.match(app, /const snackbar = useHostToast\(\)/);
  assert.match(app, /const modalOverlayOpen = useModalOverlayOpen\(\)/);
  assert.match(app, /\{snackbar && !modalOverlayOpen \? \(/);
  // 되돌리기 같은 동작은 안내를 내린 뒤 실행한다(모달 안·루트 모두 같은 저장소).
  assert.match(app, /dismissToast\(snackbar\.id\)/);
});

test('시트는 화면에 떠 있는 동안에만 호스트 자리를 차지한다(닫힌 채 남아 루트를 막지 않게)', () => {
  // 닫힘 모션이 끝날 때까지 Modal 을 붙들고 있는 시트들 — `rendered` 로만 자리를 잡는다.
  for (const file of [
    'components/AdFreeSheet.tsx', 'components/AiQuotaSheet.tsx', 'components/BulkFolderSheet.tsx',
    'components/CustomPinSheet.tsx', 'components/LocationFixSheet.tsx', 'components/NearbySavedSheet.tsx',
    'components/SortSheet.tsx', 'components/PasteLinkSheet.tsx', 'screens/AccountScreen.tsx',
  ]) {
    assert.match(read(file), /\{rendered \? <AppDialogLayer \/> : null\}/, `${file}: 닫힌 시트가 자리를 잡고 있다`);
  }
  // 열려 있을 때만 마운트되는 모달(사진 보기·파티 담기·폴더 담기)은 그대로 둔다.
  for (const file of ['components/PhotoViewer.tsx', 'components/PartyAddSheet.tsx', 'components/PlaceFolderSheet.tsx']) {
    const source = read(file);
    assert.match(source, /<AppDialogLayer \/>/, `${file}: 레이어가 없다`);
    assert.equal(/\{rendered \? <AppDialogLayer \/> : null\}/.test(source), false, `${file}: 마운트 자체가 열림 상태다`);
  }
});
