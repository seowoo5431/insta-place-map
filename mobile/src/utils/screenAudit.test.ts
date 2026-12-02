import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

/**
 * 화면 소스 회귀 검사.
 *
 * - 2026-12-02 에 `PressableScale` 의 JSX 안에 `//` 주석이 그대로 문자열로 들어가
 *   화면 터치가 먹히지 않았다. 같은 실수를 타입 검사가 잡지 못하므로 소스로 확인한다.
 * - 파티 화면은 한 화면에 네이티브 Modal 이 겹쳐 터치를 삼키던 문제를 화면 안 오버레이로
 *   바꿨다. 다시 Modal 을 넣지 않았는지도 함께 본다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsxFiles(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

/** `<Text>` 밖으로 새어 나온 JSX 문자열(=`//` 주석 실수)을 찾는다. */
function strayText(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node, inText: boolean) => {
    let textChild = inText;
    if (ts.isJsxElement(node)) {
      textChild = inText || node.openingElement.tagName.getText(sf) === 'Text';
    } else if (ts.isJsxSelfClosingElement(node)) {
      return;
    }
    if (ts.isJsxText(node)) {
      const value = node.getText(sf).trim();
      if (value.length > 0 && !inText) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        found.push(`${path.basename(file)}:${line} ${value.slice(0, 40)}`);
      }
      return;
    }
    ts.forEachChild(node, (child) => visit(child, textChild));
  };
  visit(sf, false);
  return found;
}

test('모든 .tsx: <Text> 밖으로 새어 나온 문자열이 없다', () => {
  const offenders = tsxFiles(SRC).flatMap(strayText);
  assert.deepEqual(offenders, [], offenders.join('\n'));
});

test('PartyScreen: 네이티브 Modal 을 쓰지 않는다(화면 안 오버레이)', () => {
  const source = readFileSync(path.join(SRC, 'screens', 'PartyScreen.tsx'), 'utf8');
  assert.equal(source.includes('<Modal'), false, 'PartyScreen 에 <Modal> 이 다시 들어갔다');
  assert.equal(/^\s+Modal,$/m.test(source), false, 'PartyScreen 이 Modal 을 import 한다');
});
